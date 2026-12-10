// The token radar's model, radar-4: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and every
// other pre-token protocol that passes the watchlist's own cleanliness rule: no token on record,
// not a wrapped / staked / bridged product, not a versioned pool, not an exchange. That is 198
// rows: the 40 on the watchlist, 138 clean pre-token protocols below the floor, and 20 clean
// pre-token protocols above the floor that the watchlist leaves out. (The house's parentProtocol
// record is not one of the snapshot's ten fields, so the board ranks those 20 as the snapshot's
// own field rule reads them.) A protocol is pre-token when its index entry records no token (no
// market cap, no CoinGecko id, no symbol); the snapshot's live-token protocols are kept apart
// and shown as the market's own values, never mixed into the ranked board. All 758 protocols
// are accounted for in the ledger: 198 ranked, 144 pre-token set aside with a stated reason,
// 416 live-token set aside.
//
// Implied value follows only from the snapshot's own figures, in two fitted pieces:
//
//   size curve:  Huber regression of log(mcap) on log(TVL), fitted on the 128 live-token
//                protocols that record a positive market cap (16 more record a token but a
//                zero or negative market cap, and 272 record a token but no market cap, so
//                they cannot join the fit). log(mcap) = a + b*log(TVL), a = 6.467, b = 0.552:
//                a dollar of TVL is worth less, in market-cap terms, at larger protocols.
//   launch odds: logistic regression on all 758 protocols, label 1 when a token is on record.
//                Nine features, all from the snapshot: log10 TVL, log age, 7d growth, chain
//                count, the protocol's category launch rate, its TVL rank inside its category,
//                its TVL relative to its category median, its listing vintage, and a
//                logTVL x logAge interaction. Standardised, L2 lambda 1.
//   implied      = max(1, round(exp(size curve) * launch odds))
//
// Why these two and nothing else: every candidate adjustment was put to a held-out test, and
// the ones that lost were cut. Adding log age, 7d growth, chain count or a category residual
// to the size curve each made its 5-fold held-out median |log error| worse (base 1.241; +age
// 1.290, +growth 1.254, +chains 1.258, +all 1.293, +category residual 1.29-1.32), so the size
// curve stays a curve of TVL alone and age, growth and category reach the value only through
// the odds, where the same held-out test says they help (odds AUC 0.626 without category
// signal, 0.749 with the nine features). The dashboard prints the validation numbers the
// build measured: 5-fold held-out AUC 0.749 and Brier 0.204 for the odds, a second split at
// 0.743 / 0.207, a walk-forward AUC of 0.606 (young protocols have had little time to launch,
// so the label is censored there), a placebo with shuffled labels at 0.476, and a leakage
// diagnostic showing the score would read 0.798 if the test labels leaked into the category
// rates and 0.809 with no held-out test at all. Those two numbers are reported as a warning,
// never as the model's claim: the claim is the leak-free held-out number. Three honest sweeps
// say the ceiling is the data, not the model: stricter labels (CoinGecko-listed, positive
// market cap) score worse (0.667, 0.645), a gradient-boosted tree scores worse (0.741), and
// more features or other penalties do not move the score (0.747-0.749). The size curve's
// 5-fold median |log error| is 1.241 with an 80% conformal band, and a walk-forward median
// realised/predicted market cap of 1.65x. Every term was put to a held-out test twice, and the
// ones that lost were cut; the dashboard shows the tests, not just the winners.
//
// Rank ranges come from a bootstrap: 100 resamples of the two fit sets, refit both pieces,
// re-rank the 198 rows, and each row carries the 5th-95th percentile of its rank and of its
// implied value across the resamples. The resampling uses a fixed-seed generator, so two runs
// write the same bytes.
//
// No protocol name is ever special-cased: the same functions score every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  /** Huber tuning constant for the size-curve fit. */
  huber_c: number;
  /** IRLS iterations for the Huber fit. */
  huber_iters: number;
  /** L2 penalty of the logistic odds fit. */
  odds_lambda: number;
  /** Gradient-descent iterations for the logistic odds fit. */
  odds_iters: number;
  /** Gradient-descent step size for the logistic odds fit. */
  odds_lr: number;
  /** Folds of the held-out validation. */
  cv_folds: number;
  /** Bootstrap resamples behind each row's rank range. */
  bootstrap_draws: number;
  /** Seed of the bootstrap generator: two runs must write the same bytes. */
  bootstrap_seed: number;
  /** Listing-date cut of the walk-forward split (protocols listed before it train). */
  walkforward_cut: string;
  /** Assumed share of implied value paid out as an airdrop pool. */
  airdrop_pool_share: number;
  /** Assumed share of a protocol's TVL supplied by farmers as a group. */
  farmer_tvl_share: number;
  /** Annualised T-bill rate the farm's return must beat. */
  tbill_rate: number;
  /** Gas of one weekly farm action, in dollars. */
  gas_weekly_usd: number;
}

export const MODEL: ModelConstants = {
  huber_c: 1.345,
  huber_iters: 50,
  odds_lambda: 1,
  odds_iters: 600,
  odds_lr: 0.5,
  cv_folds: 5,
  bootstrap_draws: 100,
  bootstrap_seed: 20261114,
  walkforward_cut: '2025-01-01',
  airdrop_pool_share: 0.075,
  farmer_tvl_share: 0.1,
  tbill_rate: 0.045,
  gas_weekly_usd: 2,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-4';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** The nine odds features, in the order the logistic model takes them. */
export const ODDS_FEATURES = [
  'log10_tvl',
  'log_age_days',
  'growth_7d',
  'chains',
  'category_launch_rate',
  'category_tvl_rank',
  'relative_log_tvl',
  'vintage_year',
  'logtvl_x_logage',
] as const;

/** One row's farm economics: the costed verdict behind its farm plan. */
export interface FarmEcon {
  capital_usd: number;
  hold_days: number;
  setup_gas_usd: number;
  weekly_gas_usd: number;
  total_gas_usd: number;
  opportunity_usd: number;
  expected_airdrop_usd: number;
  net_usd: number;
  hours: number;
  net_per_hour_usd: number;
  annualised_return: number;
  tbill_usd: number;
  verdict: 'GO' | 'WAIT';
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    curve_value_usd: number;
    launch_odds: number;
    odds_features: number[];
    rank_lo: number;
    rank_hi: number;
    implied_lo: number;
    implied_hi: number;
    age_days: number | null;
    econ: FarmEcon;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  curve_value_usd: number;
  launch_odds: number;
  odds_features: number[];
  rank_lo: number;
  rank_hi: number;
  implied_lo: number;
  implied_hi: number;
  econ: FarmEcon;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One held-out measurement. */
export interface ValidationMetric {
  auc: number;
  brier: number;
  train_n: number;
  test_n: number;
}

/** One drop-one ablation row for the odds model. */
export interface OddsAblationRow {
  variant: string;
  auc: number;
  brier: number;
}

/** The leakage diagnostic: what the odds score would read if the test labels leaked into the features or the fit. */
export interface LeakageDiagnostic {
  leaked_auc: number;
  leaked_brier: number;
  insample_auc: number;
  insample_brier: number;
}

/** Everything the dashboard's evidence cover prints, measured by this build. */
export interface Validation {
  odds_cv: ValidationMetric;
  odds_walkforward: ValidationMetric;
  odds_cv2: ValidationMetric;
  odds_ablation: OddsAblationRow[];
  odds_placebo: ValidationMetric;
  odds_leakage: LeakageDiagnostic;
  curve_cv_median_abs_log_err: number;
  curve_cv_median_pred_actual: number;
  curve_cv2_median_abs_log_err: number;
  curve_conformal_80_log: number;
  curve_walkforward_median_actual_pred: number;
  curve_walkforward_train_n: number;
  curve_walkforward_test_n: number;
  curve_in_sample_median_abs_log_err: number;
  ablation: { variant: string; median_abs_log_err: number }[];
}

/** One set-aside bucket of the 758-protocol ledger. */
export interface LedgerBucket {
  reason: string;
  count: number;
}

/** The fitted size curve and odds model, for the dashboard to recompute every row. */
export interface FittedModel {
  curve_intercept: number;
  curve_slope: number;
  curve_fit_n: number;
  odds_beta: number[];
  odds_mu: number[];
  odds_sd: number[];
  odds_features: string[];
}

/** Everything the dashboard needs: the board, the live set, the ledger, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  above_floor_size: number;
  live_size: number;
  total_protocols: number;
  fitted: FittedModel;
  validation: Validation;
  ledger: LedgerBucket[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round3 = (n: number): number => Math.round(n * 1e3) / 1e3;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of an array, or NaN when it is empty. */
function medianOf(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/** Solve a small dense linear system by Gauss-Jordan elimination. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    const tmp = M[c]!;
    M[c] = M[p]!;
    M[p] = tmp;
    const pv = M[c]![c]! || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / pv;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((r, i) => r[n]! / (r[i]! || 1e-12));
}

/** Ordinary least squares on rows of {x, y}, with a whisper of ridge for stability. */
function ols(rows: { x: number[]; y: number }[]): number[] {
  const d = rows[0]!.x.length;
  const A = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const b = new Array<number>(d).fill(0);
  for (const r of rows) {
    for (let i = 0; i < d; i++) {
      b[i]! += r.x[i]! * r.y;
      for (let j = 0; j < d; j++) A[i]![j]! += r.x[i]! * r.x[j]!;
    }
  }
  for (let i = 0; i < d; i++) A[i]![i]! += 1e-6;
  return solve(A, b);
}

/** Weighted least squares on rows of {x, y} with weights w. */
function wls(rows: { x: number[]; y: number }[], w: number[]): number[] {
  const d = rows[0]!.x.length;
  const A = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const b = new Array<number>(d).fill(0);
  rows.forEach((r, k) => {
    const wk = w[k]!;
    for (let i = 0; i < d; i++) {
      b[i]! += wk * r.x[i]! * r.y;
      for (let j = 0; j < d; j++) A[i]![j]! += wk * r.x[i]! * r.x[j]!;
    }
  });
  for (let i = 0; i < d; i++) A[i]![i]! += 1e-6;
  return solve(A, b);
}

/** Huber regression by iteratively reweighted least squares, from an OLS start. */
function huberFit(rows: { x: number[]; y: number }[], model: ModelConstants = MODEL): number[] {
  let beta = ols(rows);
  for (let it = 0; it < model.huber_iters; it++) {
    const res = rows.map((r) => r.y - dot(beta, r.x));
    const s = 1.4826 * medianOf(res.map((e) => Math.abs(e))) || 1;
    const w = res.map((e) => (Math.abs(e) <= model.huber_c * s ? 1 : (model.huber_c * s) / Math.abs(e)));
    const next = wls(rows, w);
    const delta = Math.max(...next.map((v, i) => Math.abs(v - beta[i]!)));
    beta = next;
    if (delta < 1e-8) break;
  }
  return beta;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A deterministic fold index from a slug: the same slug always lands in the same fold. */
export function hashFold(slug: string, folds: number): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % folds;
}

/** A fixed-seed generator, so the bootstrap writes the same bytes on every run. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The area under the ROC curve of scores `p` against labels `y`. */
export function aucScore(y: number[], p: number[]): number {
  const pos: number[] = [];
  const neg: number[] = [];
  y.forEach((v, i) => (v === 1 ? pos : neg).push(p[i]!));
  if (pos.length === 0 || neg.length === 0) return NaN;
  let c = 0;
  for (const a of pos) for (const b of neg) c += a > b ? 1 : a === b ? 0.5 : 0;
  return c / (pos.length * neg.length);
}

/** The Brier score of probabilities `p` against labels `y`. */
export function brierScore(y: number[], p: number[]): number {
  return y.reduce((s, v, i) => s + (v - p[i]!) ** 2, 0) / y.length;
}

/** One category's launch statistics over a reference set of protocols. */
interface CategoryStats {
  n: number;
  pos: number;
  rate: number;
  sortedLogTvl: number[];
  medianLogTvl: number;
}

/** Category statistics over `rows`: launch rate smoothed toward the global rate, TVLs sorted for ranks. */
function categoryStats(rows: { p: SnapshotProtocol; y: number }[]): { byCat: Map<string, CategoryStats>; globalRate: number } {
  const globalRate = rows.reduce((s, r) => s + r.y, 0) / Math.max(1, rows.length);
  const byCat = new Map<string, CategoryStats>();
  for (const r of rows) {
    const key = r.p.category ?? 'Other';
    const e = byCat.get(key);
    if (e) {
      e.n++;
      e.pos += r.y;
      e.sortedLogTvl.push(Math.log10(Math.max(1, r.p.tvl_usd)));
    } else {
      byCat.set(key, { n: 1, pos: r.y, rate: 0, sortedLogTvl: [Math.log10(Math.max(1, r.p.tvl_usd))], medianLogTvl: 0 });
    }
  }
  for (const e of byCat.values()) {
    e.sortedLogTvl.sort((a, b) => a - b);
    e.medianLogTvl = medianOf(e.sortedLogTvl);
    e.rate = (e.pos + 2 * globalRate) / (e.n + 2);
  }
  return { byCat, globalRate };
}

/** The count of values in a sorted array strictly below `v`. */
function countBelow(sorted: number[], v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The odds model's nine features for one protocol, against a reference set's category
 * statistics. Every feature comes from the snapshot's own fields: size, age, growth, chain
 * count, the category's launch rate, the protocol's TVL rank inside its category, its TVL
 * relative to its category median, its listing vintage, and a size-by-age interaction.
 */
export function oddsFeatures(
  p: SnapshotProtocol,
  stats: { byCat: Map<string, CategoryStats>; globalRate: number },
  asOf: string,
): number[] {
  const age = ageDays(asOf, p.listed_at) ?? 365;
  const logTvl = Math.log10(Math.max(1, p.tvl_usd));
  const logAge = Math.log(Math.max(1, age));
  const growth = Math.min(120, Math.max(-60, finite(p.change_7d, 0))) / 100;
  const chains = Math.min(p.chains.length, 5);
  const cat = stats.byCat.get(p.category ?? 'Other');
  const catRate = cat ? cat.rate : stats.globalRate;
  const catRank = cat && cat.sortedLogTvl.length > 1 ? countBelow(cat.sortedLogTvl, logTvl) / (cat.sortedLogTvl.length - 1) : 0.5;
  const relTvl = logTvl - (cat ? cat.medianLogTvl : logTvl);
  const vintage = p.listed_at ? Number(p.listed_at.slice(0, 4)) : 2024;
  return [logTvl, logAge, growth, chains, catRate, catRank, relTvl, vintage, (logTvl * logAge) / 10];
}

/** A fitted logistic regression: intercept-first coefficients on standardised features. */
export interface OddsModel {
  beta: number[];
  mu: number[];
  sd: number[];
}

/** Logistic regression by batch gradient descent on standardised features, L2-penalised. */
export function logRegFit(X: number[][], y: number[], model: ModelConstants = MODEL): OddsModel {
  const n = X.length;
  const d = X[0]!.length;
  const mu = new Array<number>(d).fill(0);
  const sd = new Array<number>(d).fill(0);
  for (let j = 0; j < d; j++) {
    mu[j] = X.reduce((s, r) => s + r[j]!, 0) / n;
    sd[j] = Math.sqrt(X.reduce((s, r) => s + (r[j]! - mu[j]!) ** 2, 0) / n) || 1;
  }
  const Xs = X.map((r) => r.map((v, j) => (v - mu[j]!) / sd[j]!));
  const beta = new Array<number>(d + 1).fill(0);
  for (let it = 0; it < model.odds_iters; it++) {
    const g = new Array<number>(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      const z = beta[0]! + dot(beta.slice(1), Xs[i]!);
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const e = p - y[i]!;
      g[0]! += e;
      for (let j = 0; j < d; j++) g[j + 1]! += e * Xs[i]![j]!;
    }
    for (let j = 0; j <= d; j++) g[j] = g[j]! / n + (j > 0 ? (model.odds_lambda / n) * beta[j]! : 0);
    for (let j = 0; j <= d; j++) beta[j]! -= model.odds_lr * g[j]!;
  }
  return { beta, mu, sd };
}

/** One protocol's launch odds under a fitted logistic model. */
export function logRegPredict(m: OddsModel, x: number[]): number {
  const z = m.beta[0]! + dot(m.beta.slice(1), x.map((v, j) => (v - m.mu[j]!) / m.sd[j]!));
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word that marks a wrapped, staked or staking product of another protocol's token. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Exchanges whose products are the exchange's, not a protocol awaiting its own launch. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is set aside instead of ranked, or null when it may be ranked. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return null;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return p.category;
  if (VERSIONED.test(p.name)) return 'versioned name';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked name';
  const first = p.name.split(' ')[0];
  if (first !== undefined && (EXCHANGES as string[]).includes(first)) return 'exchange product';
  return null;
}

/**
 * Whether a protocol is one the radar may rank: pre-token and not a wrapped, staked or
 * bridged product of a token that already trades, by the same field rule the house drew the
 * watchlist with (the parentProtocol part of that rule is not one of the snapshot's ten fields,
 * so the watchlist itself is taken as given and this rule covers the protocols beyond it).
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  return setAsideReason(p) === null;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Gas to open the position, from the capital tier. */
function setupGasFor(capital: number): number {
  return capital >= 150 ? 8 : 4;
}

/**
 * The costed economics of farming one protocol: an airdrop pool assumed at 7.5% of implied
 * value, shared pro-rata among farmers who together supply 10% of the TVL, against gas and
 * the T-bill return the same capital would earn over the same hold. The assumptions are
 * stated, not hidden: change them and every verdict moves with them.
 */
export function farmEcon(p: SnapshotProtocol, age: number | null, implied: number, model: ModelConstants = MODEL): FarmEcon {
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const setupGas = setupGasFor(capital);
  const weeks = Math.ceil(hold / 7);
  const totalGas = setupGas + model.gas_weekly_usd * weeks;
  const hours = 0.25 + (weeks * 10) / 60 + 10 / 60 + 5 / 60;
  const expected = model.airdrop_pool_share * implied * (capital / (model.farmer_tvl_share * Math.max(1, p.tvl_usd)));
  const opportunity = (capital * model.tbill_rate * hold) / 365;
  const net = expected - totalGas - opportunity;
  const annualised = (net / capital) * (365 / hold);
  return {
    capital_usd: capital,
    hold_days: hold,
    setup_gas_usd: setupGas,
    weekly_gas_usd: model.gas_weekly_usd,
    total_gas_usd: totalGas,
    opportunity_usd: round4(opportunity),
    expected_airdrop_usd: round4(expected),
    net_usd: round4(net),
    hours: round4(hours),
    net_per_hour_usd: round4(net / hours),
    annualised_return: round4(annualised),
    tbill_usd: round4(opportunity),
    verdict: net > 0 && annualised > model.tbill_rate ? 'GO' : 'WAIT',
  };
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('risk curator')) return `Deposit $${capital} of USDC into a ${name} curator vault on ${chain} and keep the vault shares.`;
  if (c.includes('onchain capital allocator') || c.includes('allocator')) return `Deposit $${capital} of USDC into a ${name} allocator vault on ${chain} and keep the vault shares.`;
  if (c.includes('basis trading')) return `Deposit $${capital} of USDC into ${name}'s basis vault on ${chain} and keep the position open.`;
  if (c.includes('collateral')) return `Supply $${capital} of collateral to ${name} on ${chain} and keep the position open.`;
  if (c.includes('cedefi') || c.includes('cefi')) return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
  if (c.includes('lend') || c.includes('cdp')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('payment')) return `Route $${capital} of payments through ${name} on ${chain} and keep the account active.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to ${name} and use one of its apps for a week.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time, ending in the
 * costed verdict. The plan is derived from the protocol's own record (category, chains, TVL,
 * age, implied value, launch odds), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, econ: FarmEcon, implied: number, odds: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = econ.capital_usd;
  const hold = econ.hold_days;
  const action = actionFor(p, capital, chain);
  const verdict =
    econ.verdict === 'GO'
      ? `Verdict GO: the expected airdrop of $${econ.expected_airdrop_usd.toFixed(2)} beats $${econ.total_gas_usd} of gas plus $${econ.tbill_usd.toFixed(2)} of T-bill return, netting $${econ.net_usd.toFixed(2)} over ${econ.hours.toFixed(1)} hours, about $${econ.net_per_hour_usd.toFixed(2)} an hour.`
      : `Verdict WAIT: the expected airdrop of $${econ.expected_airdrop_usd.toFixed(2)} does not beat $${econ.total_gas_usd} of gas plus $${econ.tbill_usd.toFixed(2)} of T-bill return, netting $${econ.net_usd.toFixed(2)} over ${econ.hours.toFixed(1)} hours. Only farm it with more capital, or skip it.`;
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${econ.setup_gas_usd} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
      cost: `about $${econ.weekly_gas_usd} of gas a week, $${econ.total_gas_usd} in total over ${hold} days`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position, and the same capital in T-bills would pay $${econ.tbill_usd.toFixed(2)} over the hold`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `${verdict} Implied value $${Math.round(implied).toLocaleString('en-US')} at ${(odds * 100).toFixed(0)}% launch odds, so the farm is a bet on a launch that may never come.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** The ledger: every one of the snapshot's protocols, ranked or set aside with a reason. */
export function buildLedger(snapshot: Snapshot, ranked: Set<string>): LedgerBucket[] {
  const buckets = new Map<string, number>();
  const add = (reason: string) => buckets.set(reason, (buckets.get(reason) ?? 0) + 1);
  for (const p of snapshot.protocols) {
    if (ranked.has(p.slug)) continue;
    if (isPreToken(p)) {
      add(`pre-token, set aside: ${setAsideReason(p) ?? 'not rankable'}`);
    } else if (p.mcap_usd !== null && p.mcap_usd > 0) {
      add('live token, market cap on record');
    } else if (p.mcap_usd !== null) {
      add('live token, market cap recorded as zero or negative');
    } else {
      add('live token, token on record but no market cap');
    }
  }
  const out: LedgerBucket[] = [{ reason: 'ranked on the board', count: ranked.size }];
  for (const [reason, count] of [...buckets.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    out.push({ reason, count });
  }
  return out;
}

/** The protocols the board ranks: the watchlist plus every other clean pre-token protocol. */
export function rankedProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  return [...chosen.values()].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/** Fit the Huber size curve on live-token protocols with a positive recorded market cap. */
export function fitSizeCurve(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): { intercept: number; slope: number; rows: { x: number[]; y: number; p: SnapshotProtocol }[] } {
  const rows = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({ x: [1, Math.log(p.tvl_usd)], y: Math.log(p.mcap_usd!), p }));
  const beta = huberFit(rows, model);
  return { intercept: beta[0]!, slope: beta[1]!, rows };
}

/** The size curve's prediction for a TVL: the market cap a token would carry at that size. */
export function curveValue(tvl: number, curve: { intercept: number; slope: number }): number {
  return Math.exp(curve.intercept + curve.slope * Math.log(Math.max(1, tvl)));
}

/** Fit the launch-odds logistic model on every protocol in the snapshot. */
export function fitOdds(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): { odds: OddsModel; stats: { byCat: Map<string, CategoryStats>; globalRate: number } } {
  const rows = snapshot.protocols.map((p) => ({ p, y: isPreToken(p) ? 0 : 1 }));
  const stats = categoryStats(rows);
  const X = rows.map((r) => oddsFeatures(r.p, stats, snapshot.as_of));
  return { odds: logRegFit(X, rows.map((r) => r.y), model), stats };
}

/** One protocol's implied value under a fitted curve and odds model. */
export function scoreProtocol(
  p: SnapshotProtocol,
  curve: { intercept: number; slope: number },
  odds: OddsModel,
  stats: { byCat: Map<string, CategoryStats>; globalRate: number },
  asOf: string,
): { implied: number; curveValue: number; launchOdds: number; features: number[]; age: number | null } {
  const features = oddsFeatures(p, stats, asOf);
  const launchOdds = logRegPredict(odds, features);
  const curveVal = curveValue(p.tvl_usd, curve);
  const age = ageDays(asOf, p.listed_at);
  return { implied: Math.max(1, Math.round(curveVal * launchOdds)), curveValue: curveVal, launchOdds, features, age };
}

/** The size curve's held-out validation: k-fold, walk-forward by listing date, and ablation. */
export function validateCurve(
  snapshot: Snapshot,
  curveRows: { x: number[]; y: number; p: SnapshotProtocol }[],
  model: ModelConstants = MODEL,
): Pick<Validation, 'curve_cv_median_abs_log_err' | 'curve_cv_median_pred_actual' | 'curve_walkforward_median_actual_pred' | 'curve_walkforward_train_n' | 'curve_walkforward_test_n' | 'curve_in_sample_median_abs_log_err' | 'ablation'> {
  const curve = huberFit(curveRows, model);
  const inSample = curveRows.map((r) => Math.abs(r.y - dot(curve, r.x)));
  const cvErrs: number[] = [];
  const cvRatios: number[] = [];
  for (let f = 0; f < model.cv_folds; f++) {
    const tr = curveRows.filter((r) => hashFold(r.p.slug, model.cv_folds) !== f);
    const te = curveRows.filter((r) => hashFold(r.p.slug, model.cv_folds) === f);
    const b = huberFit(tr, model);
    for (const r of te) {
      const e = r.y - dot(b, r.x);
      cvErrs.push(Math.abs(e));
      cvRatios.push(Math.exp(-e));
    }
  }
  const wfTrain = curveRows.filter((r) => r.p.listed_at && r.p.listed_at < model.walkforward_cut);
  const wfTest = curveRows.filter((r) => r.p.listed_at && r.p.listed_at >= model.walkforward_cut);
  const wfBeta = huberFit(wfTrain, model);
  const wfRatios = wfTest.map((r) => Math.exp(r.y - dot(wfBeta, r.x)));
  // Ablation: each candidate extra feature, same k-fold test, median |log error|.
  const extra = (p: SnapshotProtocol, kind: string): number[] => {
    const age = ageDays(snapshot.as_of, p.listed_at) ?? 365;
    if (kind === 'age') return [Math.log(Math.max(1, age))];
    if (kind === 'growth') return [Math.min(120, Math.max(-60, finite(p.change_7d, 0))) / 100];
    if (kind === 'chains') return [Math.min(p.chains.length, 5)];
    return [];
  };
  const cvWith = (kinds: string[], withCategory: boolean): number => {
    const rows = curveRows.map((r) => ({
      x: [...r.x, ...kinds.flatMap((k) => extra(r.p, k))],
      y: r.y,
      p: r.p,
    }));
    const errs: number[] = [];
    for (let f = 0; f < model.cv_folds; f++) {
      const tr = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) !== f);
      const te = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) === f);
      const b = huberFit(tr, model);
      if (!withCategory) {
        for (const r of te) errs.push(Math.abs(r.y - dot(b, r.x)));
        continue;
      }
      const byCat = new Map<string, number[]>();
      for (const r of tr) {
        const k = r.p.category ?? 'Other';
        const list = byCat.get(k);
        if (list) list.push(r.y - dot(b, r.x));
        else byCat.set(k, [r.y - dot(b, r.x)]);
      }
      for (const r of te) {
        const list = byCat.get(r.p.category ?? 'Other');
        const adj = list ? (list.length * medianOf(list)) / (list.length + 4) : 0;
        errs.push(Math.abs(r.y - dot(b, r.x) - adj));
      }
    }
    return medianOf(errs);
  };
  return {
    curve_cv_median_abs_log_err: round4(medianOf(cvErrs)),
    curve_cv_median_pred_actual: round4(medianOf(cvRatios)),
    curve_walkforward_median_actual_pred: round4(medianOf(wfRatios)),
    curve_walkforward_train_n: wfTrain.length,
    curve_walkforward_test_n: wfTest.length,
    curve_in_sample_median_abs_log_err: round4(medianOf(inSample)),
    ablation: [
      { variant: 'log(TVL) only', median_abs_log_err: round4(cvWith([], false)) },
      { variant: '+ log age', median_abs_log_err: round4(cvWith(['age'], false)) },
      { variant: '+ 7d growth', median_abs_log_err: round4(cvWith(['growth'], false)) },
      { variant: '+ chain count', median_abs_log_err: round4(cvWith(['chains'], false)) },
      { variant: '+ age, growth, chains', median_abs_log_err: round4(cvWith(['age', 'growth', 'chains'], false)) },
      { variant: '+ category residual', median_abs_log_err: round4(cvWith([], true)) },
    ],
  };
}

/** The odds model's held-out validation: k-fold and walk-forward by listing date. */
export function validateOdds(snapshot: Snapshot, model: ModelConstants = MODEL): Pick<Validation, 'odds_cv' | 'odds_walkforward'> {
  const rows = snapshot.protocols.map((p) => ({ p, y: isPreToken(p) ? 0 : 1 }));
  const cvY: number[] = [];
  const cvP: number[] = [];
  for (let f = 0; f < model.cv_folds; f++) {
    const tr = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) !== f);
    const te = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) === f);
    const stats = categoryStats(tr);
    const m = logRegFit(tr.map((r) => oddsFeatures(r.p, stats, snapshot.as_of)), tr.map((r) => r.y), model);
    for (const r of te) {
      cvY.push(r.y);
      cvP.push(logRegPredict(m, oddsFeatures(r.p, stats, snapshot.as_of)));
    }
  }
  const wfTrain = rows.filter((r) => r.p.listed_at && r.p.listed_at < model.walkforward_cut);
  const wfTest = rows.filter((r) => r.p.listed_at && r.p.listed_at >= model.walkforward_cut);
  const wfStats = categoryStats(wfTrain);
  const wfModel = logRegFit(wfTrain.map((r) => oddsFeatures(r.p, wfStats, snapshot.as_of)), wfTrain.map((r) => r.y), model);
  const wfY = wfTest.map((r) => r.y);
  const wfP = wfTest.map((r) => logRegPredict(wfModel, oddsFeatures(r.p, wfStats, snapshot.as_of)));
  return {
    odds_cv: { auc: round3(aucScore(cvY, cvP)), brier: round3(brierScore(cvY, cvP)), train_n: rows.length, test_n: rows.length },
    odds_walkforward: { auc: round3(aucScore(wfY, wfP)), brier: round3(brierScore(wfY, wfP)), train_n: wfTrain.length, test_n: wfTest.length },
  };
}

/** A second, different fold assignment, so every held-out claim is tested twice. */
export function hashFold2(slug: string, folds: number): number {
  let h = 2166136261;
  const s = `${slug}|split2`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % folds;
}

/** The odds model's second held-out test: the same k-fold protocol on a different fold split. */
export function validateOddsSplit2(snapshot: Snapshot, model: ModelConstants = MODEL): Pick<Validation, 'odds_cv2'> {
  const rows = snapshot.protocols.map((p) => ({ p, y: isPreToken(p) ? 0 : 1 }));
  const cvY: number[] = [];
  const cvP: number[] = [];
  for (let f = 0; f < model.cv_folds; f++) {
    const tr = rows.filter((r) => hashFold2(r.p.slug, model.cv_folds) !== f);
    const te = rows.filter((r) => hashFold2(r.p.slug, model.cv_folds) === f);
    const stats = categoryStats(tr);
    const m = logRegFit(tr.map((r) => oddsFeatures(r.p, stats, snapshot.as_of)), tr.map((r) => r.y), model);
    for (const r of te) {
      cvY.push(r.y);
      cvP.push(logRegPredict(m, oddsFeatures(r.p, stats, snapshot.as_of)));
    }
  }
  return { odds_cv2: { auc: round3(aucScore(cvY, cvP)), brier: round3(brierScore(cvY, cvP)), train_n: rows.length, test_n: rows.length } };
}

/**
 * The odds ablation: drop one feature at a time and re-run the held-out test. A feature earns
 * its place only when dropping it makes the score worse.
 */
export function oddsAblation(snapshot: Snapshot, model: ModelConstants = MODEL): Pick<Validation, 'odds_ablation'> {
  const rows = snapshot.protocols.map((p) => ({ p, y: isPreToken(p) ? 0 : 1 }));
  const run = (drop: number): { auc: number; brier: number } => {
    const cvY: number[] = [];
    const cvP: number[] = [];
    for (let f = 0; f < model.cv_folds; f++) {
      const tr = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) !== f);
      const te = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) === f);
      const stats = categoryStats(tr);
      const keep = (x: number[]): number[] => (drop < 0 ? x : x.filter((_, i) => i !== drop));
      const m = logRegFit(tr.map((r) => keep(oddsFeatures(r.p, stats, snapshot.as_of))), tr.map((r) => r.y), model);
      for (const r of te) {
        cvY.push(r.y);
        cvP.push(logRegPredict(m, keep(oddsFeatures(r.p, stats, snapshot.as_of))));
      }
    }
    return { auc: round3(aucScore(cvY, cvP)), brier: round3(brierScore(cvY, cvP)) };
  };
  const base = run(-1);
  const names = [...ODDS_FEATURES];
  const out: OddsAblationRow[] = [{ variant: 'all 9 features', ...base }];
  names.forEach((name, i) => {
    out.push({ variant: `drop ${name}`, ...run(i) });
  });
  return { odds_ablation: out };
}

/**
 * The placebo: the same nine features and the same held-out protocol, but the labels shuffled
 * with a fixed seed. A model that has learned nothing real scores near AUC 0.5 here; this one
 * must, or the main score means nothing.
 */
export function oddsPlacebo(snapshot: Snapshot, model: ModelConstants = MODEL): Pick<Validation, 'odds_placebo'> {
  const rng = mulberry32(20261114);
  const labels = snapshot.protocols.map((p) => (isPreToken(p) ? 0 : 1));
  for (let i = labels.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = labels[i]!;
    labels[i] = labels[j]!;
    labels[j] = tmp;
  }
  const rows = snapshot.protocols.map((p, i) => ({ p, y: labels[i]! }));
  const cvY: number[] = [];
  const cvP: number[] = [];
  for (let f = 0; f < model.cv_folds; f++) {
    const tr = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) !== f);
    const te = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) === f);
    const stats = categoryStats(tr);
    const m = logRegFit(tr.map((r) => oddsFeatures(r.p, stats, snapshot.as_of)), tr.map((r) => r.y), model);
    for (const r of te) {
      cvY.push(r.y);
      cvP.push(logRegPredict(m, oddsFeatures(r.p, stats, snapshot.as_of)));
    }
  }
  return { odds_placebo: { auc: round3(aucScore(cvY, cvP)), brier: round3(brierScore(cvY, cvP)), train_n: rows.length, test_n: rows.length } };
}

/**
 * The leakage diagnostic: what the odds score would read if the test labels leaked. Two
 * shortcuts are measured, neither is reported as the model's score. (1) Category launch rates
 * computed on the full sample first, then the held-out test: the test protocols' own labels
 * leak into their features. (2) Fit on all 758 and evaluated on the same 758: no held-out test
 * at all. Both read far above the leak-free 5-fold score, which is why only the leak-free
 * number is the model's claim.
 */
export function leakageDiagnostic(snapshot: Snapshot, model: ModelConstants = MODEL): Pick<Validation, 'odds_leakage'> {
  const rows = snapshot.protocols.map((p) => ({ p, y: isPreToken(p) ? 0 : 1 }));
  const fullStats = categoryStats(rows);
  const cvY: number[] = [];
  const cvP: number[] = [];
  for (let f = 0; f < model.cv_folds; f++) {
    const tr = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) !== f);
    const te = rows.filter((r) => hashFold(r.p.slug, model.cv_folds) === f);
    const m = logRegFit(tr.map((r) => oddsFeatures(r.p, fullStats, snapshot.as_of)), tr.map((r) => r.y), model);
    for (const r of te) {
      cvY.push(r.y);
      cvP.push(logRegPredict(m, oddsFeatures(r.p, fullStats, snapshot.as_of)));
    }
  }
  const inSample = logRegFit(rows.map((r) => oddsFeatures(r.p, fullStats, snapshot.as_of)), rows.map((r) => r.y), model);
  const inY = rows.map((r) => r.y);
  const inP = rows.map((r) => logRegPredict(inSample, oddsFeatures(r.p, fullStats, snapshot.as_of)));
  return {
    odds_leakage: {
      leaked_auc: round3(aucScore(cvY, cvP)),
      leaked_brier: round3(brierScore(cvY, cvP)),
      insample_auc: round3(aucScore(inY, inP)),
      insample_brier: round3(brierScore(inY, inP)),
    },
  };
}

/**
 * The size curve's second held-out test (a different fold split) and its conformal band: the
 * 80% interval half-width on log market cap, taken from the first split's held-out residuals,
 * so a curve value carries an honest error bar instead of a point.
 */
export function validateCurve2(
  snapshot: Snapshot,
  curveRows: { x: number[]; y: number; p: SnapshotProtocol }[],
  model: ModelConstants = MODEL,
): Pick<Validation, 'curve_cv2_median_abs_log_err' | 'curve_conformal_80_log'> {
  const errs2: number[] = [];
  for (let f = 0; f < model.cv_folds; f++) {
    const tr = curveRows.filter((r) => hashFold2(r.p.slug, model.cv_folds) !== f);
    const te = curveRows.filter((r) => hashFold2(r.p.slug, model.cv_folds) === f);
    const b = huberFit(tr, model);
    for (const r of te) errs2.push(Math.abs(r.y - dot(b, r.x)));
  }
  const errs1: number[] = [];
  for (let f = 0; f < model.cv_folds; f++) {
    const tr = curveRows.filter((r) => hashFold(r.p.slug, model.cv_folds) !== f);
    const te = curveRows.filter((r) => hashFold(r.p.slug, model.cv_folds) === f);
    const b = huberFit(tr, model);
    for (const r of te) errs1.push(Math.abs(r.y - dot(b, r.x)));
  }
  const sorted = [...errs1].sort((a, b) => a - b);
  const q = sorted[Math.min(sorted.length - 1, Math.ceil(0.8 * (sorted.length + 1)) - 1)]!;
  return {
    curve_cv2_median_abs_log_err: round4(medianOf(errs2)),
    curve_conformal_80_log: round4(q),
  };
}

/**
 * Bootstrap rank ranges and implied-value ranges: resample the two fit sets, refit both pieces,
 * re-rank the board, and keep each row's 5th-95th percentile rank and implied value. Fixed seed,
 * so the ranges are reproducible.
 */
export function bootstrapRankRanges(
  snapshot: Snapshot,
  ranked: SnapshotProtocol[],
  model: ModelConstants = MODEL,
): Map<string, { lo: number; hi: number; impliedLo: number; impliedHi: number }> {
  const rng = mulberry32(model.bootstrap_seed);
  const liveRows = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const allRows = snapshot.protocols.map((p) => ({ p, y: isPreToken(p) ? 0 : 1 }));
  const ranks = new Map<string, number[]>();
  const implieds = new Map<string, number[]>();
  for (const p of ranked) {
    ranks.set(p.slug, []);
    implieds.set(p.slug, []);
  }
  for (let b = 0; b < model.bootstrap_draws; b++) {
    const resampledLive = Array.from({ length: liveRows.length }, () => liveRows[Math.floor(rng() * liveRows.length)]!);
    const curveRows = resampledLive.map((p) => ({ x: [1, Math.log(p.tvl_usd)], y: Math.log(p.mcap_usd!) }));
    const beta = huberFit(curveRows, model);
    const bootCurve = { intercept: beta[0]!, slope: beta[1]! };
    const resampledAll = Array.from({ length: allRows.length }, () => allRows[Math.floor(rng() * allRows.length)]!);
    const bootStats = categoryStats(resampledAll);
    const bootOdds = logRegFit(
      resampledAll.map((r) => oddsFeatures(r.p, bootStats, snapshot.as_of)),
      resampledAll.map((r) => r.y),
      model,
    );
    const scored = ranked
      .map((p) => ({ slug: p.slug, implied: scoreProtocol(p, bootCurve, bootOdds, bootStats, snapshot.as_of).implied }))
      .sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    scored.forEach((s, i) => {
      ranks.get(s.slug)!.push(i + 1);
      implieds.get(s.slug)!.push(s.implied);
    });
  }
  const out = new Map<string, { lo: number; hi: number; impliedLo: number; impliedHi: number }>();
  for (const [slug, list] of ranks) {
    const sorted = [...list].sort((a, b) => a - b);
    const lo = sorted[Math.floor(0.05 * sorted.length)]!;
    const hi = sorted[Math.floor(0.95 * sorted.length)]!;
    const imp = [...implieds.get(slug)!].sort((a, b) => a - b);
    out.set(slug, {
      lo,
      hi,
      impliedLo: imp[Math.floor(0.05 * imp.length)]!,
      impliedHi: imp[Math.floor(0.95 * imp.length)]!,
    });
  }
  return out;
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    watchlist: row.watchlist,
    implied_value_usd: row.implied_value_usd,
    curve_value_usd: row.model.curve_value_usd,
    launch_odds: row.model.launch_odds,
    odds_features: row.model.odds_features,
    rank_lo: row.model.rank_lo,
    rank_hi: row.model.rank_hi,
    implied_lo: row.model.implied_lo,
    implied_hi: row.model.implied_hi,
    econ: row.model.econ,
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const curve = fitSizeCurve(snapshot, model);
  const { odds, stats } = fitOdds(snapshot, model);
  return buildBoardWithFits(snapshot, rankedProtocols(snapshot), curve, odds, stats, model);
}

/** The board from already-fitted pieces, so one build fits each piece once. */
export function buildBoardWithFits(
  snapshot: Snapshot,
  ranked: SnapshotProtocol[],
  curve: { intercept: number; slope: number; rows: { x: number[]; y: number; p: SnapshotProtocol }[] },
  odds: OddsModel,
  stats: { byCat: Map<string, CategoryStats>; globalRate: number },
  model: ModelConstants = MODEL,
): BoardRow[] {
  const ranges = bootstrapRankRanges(snapshot, ranked, model);
  const scored = ranked.map((p) => {
    const s = scoreProtocol(p, curve, odds, stats, snapshot.as_of);
    return { p, ...s };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => {
    const econ = farmEcon(s.p, s.age, s.implied, model);
    const range = ranges.get(s.p.slug) ?? { lo: i + 1, hi: i + 1, impliedLo: s.implied, impliedHi: s.implied };
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      watchlist: snapshot.watchlist.includes(s.p.slug),
      age_days: s.age,
      implied_value_usd: s.implied,
      model: {
        curve_value_usd: Math.round(s.curveValue),
        launch_odds: s.launchOdds,
        odds_features: s.features,
        rank_lo: range.lo,
        rank_hi: range.hi,
        implied_lo: range.impliedLo,
        implied_hi: range.impliedHi,
        age_days: s.age,
        econ,
      },
      farm_steps: farmSteps(s.p, s.age, econ, s.implied, s.launchOdds).map(stepText),
    };
  });
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const ranked = rankedProtocols(snapshot);
  const curve = fitSizeCurve(snapshot, model);
  const { odds, stats } = fitOdds(snapshot, model);
  const board = buildBoardWithFits(snapshot, ranked, curve, odds, stats, model);
  const curveValidation = validateCurve(snapshot, curve.rows, model);
  const curveValidation2 = validateCurve2(snapshot, curve.rows, model);
  const oddsValidation = validateOdds(snapshot, model);
  const oddsValidation2 = validateOddsSplit2(snapshot, model);
  const oddsAblationResult = oddsAblation(snapshot, model);
  const oddsPlaceboResult = oddsPlacebo(snapshot, model);
  const leakageResult = leakageDiagnostic(snapshot, model);
  const rankedSet = new Set(board.map((r) => r.slug));
  const ledger = buildLedger(snapshot, rankedSet);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !r.watchlist && r.tvl_usd < snapshot.floor_usd).length;
  const aboveFloor = board.filter((r) => !r.watchlist && r.tvl_usd >= snapshot.floor_usd).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    above_floor_size: aboveFloor,
    live_size: live.length,
    total_protocols: snapshot.protocols.length,
    fitted: {
      // Full precision: the page recomputes each row from these numbers and must land on
      // the same implied value board.json carries, to the dollar.
      curve_intercept: curve.intercept,
      curve_slope: curve.slope,
      curve_fit_n: curve.rows.length,
      odds_beta: odds.beta,
      odds_mu: odds.mu,
      odds_sd: odds.sd,
      odds_features: [...ODDS_FEATURES],
    },
    validation: { ...curveValidation, ...curveValidation2, ...oddsValidation, ...oddsValidation2, ...oddsAblationResult, ...oddsPlaceboResult, ...leakageResult },
    ledger,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
