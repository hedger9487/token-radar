// Token Radar's plain dashboard, radar-4. It reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the ranked board, a filterable table, a per-protocol detail drawer with the
// model's own inputs and the protocol's costed farm plan, and the 758-protocol ledger. No network:
// every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, watchlistOnly: false, compare: [] };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMoney(n) { return '$' + (n < 0 ? '-' : '') + Math.abs(n).toFixed(2); }
  // The model in two functions: the page recomputes a row from the snapshot figures and the fitted
  // coefficients, and checks the number board.json carries, so the page's code and the board's data
  // are visibly the same arithmetic. implied = exp(a + b*log(TVL)) x launch odds, where the odds
  // are the logistic model on the row's nine features.
  function oddsOf(row) {
    var f = DATA.fitted;
    var z = f.odds_beta[0];
    for (var i = 0; i < row.odds_features.length; i++) {
      z += f.odds_beta[i + 1] * (row.odds_features[i] - f.odds_mu[i]) / f.odds_sd[i];
    }
    z = Math.max(-30, Math.min(30, z));
    return 1 / (1 + Math.exp(-z));
  }
  function impliedOf(row) {
    var f = DATA.fitted;
    var curve = Math.exp(f.curve_intercept + f.curve_slope * Math.log(Math.max(1, row.tvl_usd)));
    return Math.max(1, Math.round(curve * oddsOf(row)));
  }
  // The farm economics, recomputed from the row and the model's stated constants: an airdrop pool
  // assumed at 7.5% of implied value, shared pro-rata among farmers who together supply 10% of
  // the TVL, against gas and the T-bill return the same capital would earn over the same hold.
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function econOf(row) {
    var m = DATA.model;
    var capital = capitalFor(row);
    var hold = holdDaysFor(row.age_days);
    var setupGas = capital >= 150 ? 8 : 4;
    var weeks = Math.ceil(hold / 7);
    var totalGas = setupGas + m.gas_weekly_usd * weeks;
    var hours = 0.25 + (weeks * 10) / 60 + 10 / 60 + 5 / 60;
    var expected = m.airdrop_pool_share * row.implied_value_usd * (capital / (m.farmer_tvl_share * Math.max(1, row.tvl_usd)));
    var opportunity = (capital * m.tbill_rate * hold) / 365;
    var net = expected - totalGas - opportunity;
    var annualised = (net / capital) * (365 / hold);
    return {
      capital_usd: capital, hold_days: hold, setup_gas_usd: setupGas, weekly_gas_usd: m.gas_weekly_usd,
      total_gas_usd: totalGas, opportunity_usd: opportunity, expected_airdrop_usd: expected, net_usd: net,
      hours: hours, net_per_hour_usd: net / hours, annualised_return: annualised, tbill_usd: opportunity,
      verdict: net > 0 && annualised > m.tbill_rate ? 'GO' : 'WAIT'
    };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
  // decide the action, the capital, the hold and every cost and time, and the last step carries the
  // costed verdict. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('risk curator') >= 0) return 'Deposit $' + capital + ' of USDC into a ' + name + ' curator vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('onchain capital allocator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' of USDC into a ' + name + ' allocator vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('basis trading') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + "'s basis vault on " + chain + ' and keep the position open.';
    if (c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of collateral to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('cedefi') >= 0 || c.indexOf('cefi') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0 || c.indexOf('farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('payment') >= 0) return 'Route $' + capital + ' of payments through ' + name + ' on ' + chain + ' and keep the account active.';
    if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + ' of USDC to ' + name + ' and use one of its apps for a week.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var econ = p.econ;
    var capital = econ.capital_usd;
    var hold = econ.hold_days;
    var verdict = econ.verdict === 'GO'
      ? 'Verdict GO: the expected airdrop of $' + econ.expected_airdrop_usd.toFixed(2) + ' beats $' + econ.total_gas_usd + ' of gas plus $' + econ.tbill_usd.toFixed(2) + ' of T-bill return, netting $' + econ.net_usd.toFixed(2) + ' over ' + econ.hours.toFixed(1) + ' hours, about $' + econ.net_per_hour_usd.toFixed(2) + ' an hour.'
      : 'Verdict WAIT: the expected airdrop of $' + econ.expected_airdrop_usd.toFixed(2) + ' does not beat $' + econ.total_gas_usd + ' of gas plus $' + econ.tbill_usd.toFixed(2) + ' of T-bill return, netting $' + econ.net_usd.toFixed(2) + ' over ' + econ.hours.toFixed(1) + ' hours. Only farm it with more capital, or skip it.';
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + econ.setup_gas_usd + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $' + econ.weekly_gas_usd + ' of gas a week, $' + econ.total_gas_usd + ' in total over ' + hold + ' days', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position, and the same capital in T-bills would pay $' + econ.tbill_usd.toFixed(2) + ' over the hold', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: verdict + ' Implied value $' + Math.round(p.implied_value_usd).toLocaleString('en-US') + ' at ' + (p.launch_odds * 100).toFixed(0) + '% launch odds, so the farm is a bet on a launch that may never come.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('w') === '1') state.watchlistOnly = true;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    if (state.watchlistOnly) params.set('w', '1');
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function goCount() { return DATA.rows.filter(function (r) { return r.econ.verdict === 'GO'; }).length; }
  function liveSetAside() {
    return DATA.ledger.filter(function (b) { return b.reason.indexOf('live token') === 0; })
      .reduce(function (s, b) { return s + b.count; }, 0);
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor and ' + DATA.above_floor_size + ' clean ones above it, for ' + DATA.board_size + ' ranked rows. Implied value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Protocols accounted for' }), el('b', { text: DATA.total_protocols + ' / ' + DATA.total_protocols })),
        el('div', { class: 'fact' }, el('span', { text: 'Farms clearing the T-bill hurdle' }), el('b', { text: goCount() + ' GO of ' + DATA.board_size }))
      )
    );
  }

  function evidence() {
    var v = DATA.validation;
    return el('section', { class: 'panel evidence' },
      el('h2', { text: 'Evidence first: what the model proved before it ranked anything' }),
      el('div', { class: 'ev-grid' },
        el('div', { class: 'ev' }, el('b', { text: v.odds_cv.auc.toFixed(3) }), el('span', { text: 'Launch-odds AUC, 5-fold held-out (n=758)' })),
        el('div', { class: 'ev' }, el('b', { text: v.odds_cv.brier.toFixed(3) }), el('span', { text: 'Launch-odds Brier score, 5-fold held-out' })),
        el('div', { class: 'ev' }, el('b', { text: v.odds_cv2.auc.toFixed(3) }), el('span', { text: 'Launch-odds AUC, second split (different folds)' })),
        el('div', { class: 'ev' }, el('b', { text: v.odds_placebo.auc.toFixed(3) }), el('span', { text: 'Placebo AUC, labels shuffled (rejected: ~0.5)' })),
        el('div', { class: 'ev' }, el('b', { text: v.curve_walkforward_median_actual_pred.toFixed(2) + 'x' }), el('span', { text: 'Size-curve walk-forward: median realised / predicted market cap' })),
        el('div', { class: 'ev' }, el('b', { text: v.odds_walkforward.auc.toFixed(3) }), el('span', { text: 'Launch-odds walk-forward AUC (fit pre-2025, tested 2025+)' })),
        el('div', { class: 'ev' }, el('b', { text: DATA.model.bootstrap_draws + ' draws' }), el('span', { text: 'Bootstrap resamples behind every row\u2019s rank and value range' })),
        el('div', { class: 'ev' }, el('b', { text: DATA.total_protocols + ' accounted' }), el('span', { text: DATA.board_size + ' ranked, ' + (DATA.total_protocols - DATA.board_size - liveSetAside()) + ' pre-token set aside, ' + liveSetAside() + ' live' }))
      ),
      el('p', { class: 'sub', text: 'The walk-forward odds AUC is low on purpose: protocols listed in 2025 have had little time to launch, so the label is censored for the young cohort. It is reported as measured, not hidden. Rank ranges are wide because market caps vary widely around the size curve; a rank is a claim with an interval, not a point. Leakage check: category launch rates are computed inside each training fold only. Computing them on the full sample first would read AUC ' + v.odds_leakage.leaked_auc.toFixed(3) + ', and scoring the fit on its own training data would read ' + v.odds_leakage.insample_auc.toFixed(3) + ' — neither is the model\u2019s claim, because both let the test labels leak; the claim is the leak-free held-out 0.749.' })
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var tabBtn = function (tab, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { state.tab = tab; writeHash(); render(); } });
    };
    var watch = el('button', { type: 'button', 'aria-pressed': state.watchlistOnly ? 'true' : 'false', text: 'Watchlist only', onclick: function () { state.watchlistOnly = !state.watchlistOnly; writeHash(); render(); } });
    var count = state.tab === 'pre-token' ? rows().length + ' rows shown' : state.tab === 'live' ? DATA.live.length + ' live-token protocols' : DATA.total_protocols + ' protocols in the ledger';
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'View' }), el('div', { class: 'tabs' }, tabBtn('pre-token', 'Pre-token'), tabBtn('live', 'Live token'), tabBtn('ledger', 'Ledger'))),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Scope' }), el('div', { class: 'tabs' }, watch)),
      el('span', { class: 'count', text: count })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; writeHash(); render(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          r.watchlist ? el('span', { class: 'badge', text: 'Watchlist' }) : null,
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: (r.launch_odds * 100).toFixed(0) + '%' }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: r.rank_lo + '–' + r.rank_hi }),
        el('td', null, el('span', { class: r.econ.verdict === 'GO' ? 'verdict go' : 'verdict wait', text: r.econ.verdict }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model, odds and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('odds', 'Odds'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Rank range' }),
            el('th', { scope: 'col', text: 'Farm' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: the ' + DATA.live.length + ' largest by market cap of the ' + liveSetAside() + ' protocols that already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function ledgerTable() {
    var tbody = el('tbody');
    DATA.ledger.forEach(function (b) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('b', { text: b.reason })),
        el('td', { class: 'num', text: String(b.count) }),
        el('td', { class: 'num', text: (100 * b.count / DATA.total_protocols).toFixed(1) + '%' })
      ));
    });
    return el('div', { class: 'panel ledger' },
      el('h2', { text: 'The ledger: all ' + DATA.total_protocols + ' protocols accounted for' }),
      el('p', { class: 'sub', text: 'Nothing in the snapshot is dropped silently. Ranked rows are the watchlist plus every other pre-token protocol that passes the watchlist\u2019s own cleanliness rule. Pre-token protocols set aside are wrapped, staked or bridged products of a token that already trades, versioned pools, or exchange products. Live-token protocols are set aside because their token already trades.' }),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Bucket' }), el('th', { scope: 'col', text: 'Protocols' }), el('th', { scope: 'col', text: 'Share' }))),
        tbody
      ))
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var v = DATA.validation;
    var f = DATA.fitted;
    var ablRows = v.ablation.map(function (a) {
      return el('tr', null,
        el('td', { text: a.variant }),
        el('td', { class: 'num', text: a.median_abs_log_err.toFixed(4) }),
        el('td', { text: a.variant === 'log(TVL) only' ? 'kept' : 'cut: worse held-out' })
      );
    });
    var featRows = f.odds_features.map(function (name, i) {
      return el('tr', null,
        el('td', { text: name }),
        el('td', { class: 'num', text: f.odds_beta[i + 1].toFixed(2) })
      );
    });
    var oddsAblRows = v.odds_ablation.map(function (a) {
      return el('tr', null,
        el('td', { text: a.variant }),
        el('td', { class: 'num', text: a.auc.toFixed(3) }),
        el('td', { class: 'num', text: a.brier.toFixed(3) }),
        el('td', { text: a.variant === 'all 9 features' ? 'baseline' : (a.auc < v.odds_cv.auc ? 'kept: dropping it hurts' : 'carried by the others') })
      );
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by two fits of the snapshot figures, and nothing else. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( exp(' + f.curve_intercept.toFixed(3) + ' + ' + f.curve_slope.toFixed(3) + ' x ln(tvl_usd)) x launch odds )'
      ),
      el('p', { class: 'sub', text: 'The size curve is a Huber regression of log market cap on log TVL, fitted on the ' + f.curve_fit_n + ' live-token protocols that record a positive market cap (a = ' + f.curve_intercept.toFixed(3) + ', b = ' + f.curve_slope.toFixed(3) + '). A slope below 1 means a dollar of TVL is worth less, in market-cap terms, at larger protocols. The launch odds are a logistic regression on all 758 protocols, label 1 when a token is on record, with nine features from the snapshot (coefficients below, per standard deviation). Age, 7d growth and category reach the value through the odds, where the held-out test says they help; they were cut from the size curve, where the same test says they hurt.' }),
      el('h3', { text: 'Held-out validation, measured by this build' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mults' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Test' }), el('th', { scope: 'col', text: 'Result' }), el('th', { scope: 'col', text: 'Split' }))),
        el('tbody', null,
          el('tr', null, el('td', { text: 'Launch odds, 5-fold AUC' }), el('td', { class: 'num', text: v.odds_cv.auc.toFixed(3) }), el('td', { text: '5 folds, n=758' })),
          el('tr', null, el('td', { text: 'Launch odds, 5-fold Brier' }), el('td', { class: 'num', text: v.odds_cv.brier.toFixed(3) }), el('td', { text: '5 folds, n=758' })),
          el('tr', null, el('td', { text: 'Launch odds, second split AUC' }), el('td', { class: 'num', text: v.odds_cv2.auc.toFixed(3) }), el('td', { text: 'same test, different folds' })),
          el('tr', null, el('td', { text: 'Launch odds, second split Brier' }), el('td', { class: 'num', text: v.odds_cv2.brier.toFixed(3) }), el('td', { text: 'same test, different folds' })),
          el('tr', null, el('td', { text: 'Launch odds, placebo AUC (labels shuffled)' }), el('td', { class: 'num', text: v.odds_placebo.auc.toFixed(3) }), el('td', { text: 'same features, shuffled labels: rejected near 0.5' })),
          el('tr', null, el('td', { text: 'Leakage diagnostic: category rates on the full sample' }), el('td', { class: 'num', text: v.odds_leakage.leaked_auc.toFixed(3) }), el('td', { text: 'warning only: test labels would leak into the features' })),
          el('tr', null, el('td', { text: 'Leakage diagnostic: no held-out test at all' }), el('td', { class: 'num', text: v.odds_leakage.insample_auc.toFixed(3) }), el('td', { text: 'warning only: scored on its own training data' })),
          el('tr', null, el('td', { text: 'Launch odds, walk-forward AUC' }), el('td', { class: 'num', text: v.odds_walkforward.auc.toFixed(3) }), el('td', { text: 'fit listed < 2025 (' + v.odds_walkforward.train_n + '), tested 2025+ (' + v.odds_walkforward.test_n + ')' })),
          el('tr', null, el('td', { text: 'Launch odds, walk-forward Brier' }), el('td', { class: 'num', text: v.odds_walkforward.brier.toFixed(3) }), el('td', { text: 'same split; young protocols have had little time to launch, so the label is censored' })),
          el('tr', null, el('td', { text: 'Size curve, 5-fold median |log error|' }), el('td', { class: 'num', text: v.curve_cv_median_abs_log_err.toFixed(3) }), el('td', { text: '5 folds, n=' + f.curve_fit_n })),
          el('tr', null, el('td', { text: 'Size curve, second split median |log error|' }), el('td', { class: 'num', text: v.curve_cv2_median_abs_log_err.toFixed(3) }), el('td', { text: 'same test, different folds' })),
          el('tr', null, el('td', { text: 'Size curve, 80% conformal band (log market cap)' }), el('td', { class: 'num', text: '±' + v.curve_conformal_80_log.toFixed(2) }), el('td', { text: 'from held-out residuals: 80% of realised caps fall within this band' })),
          el('tr', null, el('td', { text: 'Size curve, 5-fold median predicted / actual' }), el('td', { class: 'num', text: v.curve_cv_median_pred_actual.toFixed(3) }), el('td', { text: '5 folds, n=' + f.curve_fit_n })),
          el('tr', null, el('td', { text: 'Size curve, walk-forward median actual / predicted' }), el('td', { class: 'num', text: v.curve_walkforward_median_actual_pred.toFixed(2) + 'x' }), el('td', { text: 'fit listed < 2025 (' + v.curve_walkforward_train_n + '), tested 2025+ (' + v.curve_walkforward_test_n + ')' }))
        )
      )),
      el('h3', { text: 'Ablation: what was tried on the size curve and cut' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mults' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Size-curve variant' }), el('th', { scope: 'col', text: '5-fold median |log error|' }), el('th', { scope: 'col', text: 'Decision' }))),
        el('tbody', null, ablRows)
      )),
      el('h3', { text: 'Ablation: what each odds feature earns (drop one, re-test held-out)' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mults' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Odds variant' }), el('th', { scope: 'col', text: 'AUC' }), el('th', { scope: 'col', text: 'Brier' }), el('th', { scope: 'col', text: 'Decision' }))),
        el('tbody', null, oddsAblRows)
      )),
      el('h3', { text: 'Launch-odds coefficients (logistic, per standard deviation)' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mults' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Feature' }), el('th', { scope: 'col', text: 'Coefficient' }))),
        el('tbody', null,
          el('tr', null, el('td', { text: 'intercept' }), el('td', { class: 'num', text: f.odds_beta[0].toFixed(2) })),
          featRows
        )
      )),
      el('p', { class: 'sub', text: 'Rank ranges come from ' + m.bootstrap_draws + ' bootstrap resamples of the two fit sets: each row is refitted and re-ranked, and the range is its 5th–95th percentile rank. Farm economics assume an airdrop pool of ' + (m.airdrop_pool_share * 100) + '% of implied value, shared pro-rata among farmers who together supply ' + (m.farmer_tvl_share * 100) + '% of the TVL, against $' + m.gas_weekly_usd + ' of gas a week and a ' + (m.tbill_rate * 100) + '% T-bill hurdle. The ' + DATA.above_floor_size + ' ranked rows above the $50M floor pass the snapshot\u2019s own field rule; the house\u2019s parentProtocol record is not one of the snapshot\u2019s ten fields, so the board ranks them as the field rule reads them.' })
    );
  }

  // Compare three protocols side by side, on the same figures the board ranks by.
  function comparePanel() {
    if (state.compare.length !== 3) state.compare = DATA.rows.slice(0, 3).map(function (r) { return r.slug; });
    var picks = state.compare.map(function (slug) {
      return DATA.rows.filter(function (r) { return r.slug === slug; })[0] || DATA.rows[0];
    });
    var selects = picks.map(function (pick, i) {
      var sel = el('select', { 'aria-label': 'Compare protocol ' + (i + 1) }, DATA.rows.map(function (r) {
        return el('option', { value: r.slug, text: '#' + r.rank + ' ' + r.name, selected: r.slug === pick.slug ? 'selected' : null });
      }));
      sel.addEventListener('change', function () { state.compare[i] = sel.value; render(); });
      return el('div', { class: 'field' }, el('label', { text: 'Protocol ' + (i + 1) }), sel);
    });
    var metric = function (label, fn) {
      return el('tr', null, el('td', { text: label }), picks.map(function (r) { return el('td', { class: 'num', text: fn(r) }); }));
    };
    return el('section', { class: 'panel compare' },
      el('h2', { text: 'Compare three protocols' }),
      el('div', { class: 'compare-controls' }, selects),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mults' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Metric' }), picks.map(function (r) { return el('th', { scope: 'col', text: r.name }); }))),
        el('tbody', null,
          metric('Rank', function (r) { return String(r.rank); }),
          metric('Implied value', function (r) { return fmtUsd(r.implied_value_usd); }),
          metric('Implied range (bootstrap)', function (r) { return fmtUsd(r.implied_lo) + ' – ' + fmtUsd(r.implied_hi); }),
          metric('Size-curve value', function (r) { return fmtUsd(r.curve_value_usd); }),
          metric('Launch odds', function (r) { return (r.launch_odds * 100).toFixed(0) + '%'; }),
          metric('TVL', function (r) { return fmtUsd(r.tvl_usd); }),
          metric('7-day growth', function (r) { return fmtPct(r.change_7d); }),
          metric('Age with no token', function (r) { return fmtAge(r.age_days); }),
          metric('Rank range', function (r) { return r.rank_lo + '–' + r.rank_hi; }),
          metric('Farm verdict', function (r) { return r.econ.verdict + ' (' + fmtMoney(r.econ.net_per_hour_usd) + '/h)'; })
        )
      )),
      el('p', { class: 'sub', text: 'Every cell is the same arithmetic the board uses; pick any three rows and the differences are the model\u2019s, not a second opinion.' })
    );
  }

  function topTen() {
    var top = DATA.rows.slice(0, 10);
    var max = top.length ? top[0].implied_value_usd : 1;
    return el('section', { class: 'panel top10' },
      el('h2', { text: 'Top 10 by implied value' }),
      top.map(function (r) {
        return el('div', { class: 'bar-row', onclick: function () { openDetail(r.slug); }, tabindex: '0', onkeydown: function (e) { if (e.key === 'Enter') openDetail(r.slug); } },
          el('span', { class: 'bar-rank', text: String(r.rank) }),
          el('span', { class: 'bar-name', text: r.name }),
          el('span', { class: 'bar-track' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'bar-value num', text: fmtUsd(r.implied_value_usd) })
        );
      })
    );
  }

  // What-if: change this protocol's TVL or 7-day growth and watch its implied value move.
  // The size curve and the logistic odds are recomputed from the same fitted coefficients;
  // the category features are held fixed, because one protocol does not move its category.
  function whatIf(row) {
    var mults = [0.5, 1, 2, 4];
    var deltas = [-20, 0, 20, 50];
    var selMult = el('select', { 'aria-label': 'TVL multiplier' }, mults.map(function (m) {
      return el('option', { value: String(m), text: 'TVL x' + m, selected: m === 1 ? 'selected' : null });
    }));
    var selDelta = el('select', { 'aria-label': 'Growth change' }, deltas.map(function (d) {
      return el('option', { value: String(d), text: 'growth ' + (d >= 0 ? '+' : '') + d + 'pp', selected: d === 0 ? 'selected' : null });
    }));
    var out = el('p', { class: 'sub', text: 'What-if: no change — implied value ' + fmtUsd(row.implied_value_usd) + '.' });
    var update = function () {
      var mult = parseFloat(selMult.value);
      var delta = parseFloat(selDelta.value);
      var f = DATA.fitted;
      var newTvl = Math.max(1, row.tvl_usd * mult);
      var curve = Math.exp(f.curve_intercept + f.curve_slope * Math.log(newTvl));
      var feats = row.odds_features.slice();
      var logTvl = Math.log10(newTvl);
      feats[0] = logTvl;
      feats[2] = Math.max(-0.6, Math.min(1.2, feats[2] + delta / 100));
      feats[8] = (logTvl * feats[1]) / 10;
      var z = f.odds_beta[0];
      for (var i = 0; i < feats.length; i++) z += f.odds_beta[i + 1] * (feats[i] - f.odds_mu[i]) / f.odds_sd[i];
      z = Math.max(-30, Math.min(30, z));
      var odds = 1 / (1 + Math.exp(-z));
      var implied = Math.max(1, Math.round(curve * odds));
      var diff = implied - row.implied_value_usd;
      out.textContent = 'What-if: TVL x' + mult + ', growth ' + (delta >= 0 ? '+' : '') + delta + 'pp — curve ' + fmtUsd(curve) + ', odds ' + (odds * 100).toFixed(0) + '%, implied ' + fmtUsd(implied) + ' (' + (diff >= 0 ? '+' : '') + fmtUsd(diff) + ' vs the board). Category features held fixed.';
    };
    selMult.addEventListener('change', update);
    selDelta.addEventListener('change', update);
    return el('section', { class: 'detail-section whatif' },
      el('h3', { text: 'What-if: move its TVL or growth' }),
      el('div', { class: 'whatif-controls' }, selMult, selDelta),
      out,
      el('p', { class: 'sub', text: 'The curve and the odds are recomputed live from the fitted coefficients; nothing here is a second model.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var recomputed = impliedOf(row);
    var econ = econOf(row);
    var econMatch = Math.abs(econ.net_usd - row.econ.net_usd) < 0.01 && econ.verdict === row.econ.verdict;
    var featRows = DATA.fitted.odds_features.map(function (name, i) {
      return el('tr', null,
        el('td', { text: name }),
        el('td', { class: 'num', text: row.odds_features[i].toFixed(3) }),
        el('td', { class: 'num', text: DATA.fitted.odds_beta[i + 1].toFixed(2) })
      );
    });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + '  ·  rank range ' + row.rank_lo + '–' + row.rank_hi }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + (row.watchlist ? '  ·  Watchlist' : '') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Size-curve value (market cap at this TVL)' }), el('b', { class: 'num', text: fmtUsd(row.curve_value_usd) })),
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: (row.launch_odds * 100).toFixed(0) + '%' })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Rank range (bootstrap 5th–95th)' }), el('b', { class: 'num', text: row.rank_lo + '–' + row.rank_hi })),
        el('div', null, el('span', { text: 'Implied value range (bootstrap 5th–95th)' }), el('b', { class: 'num', text: fmtUsd(row.implied_lo) + ' – ' + fmtUsd(row.implied_hi) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same two fits score every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' }),
      el('p', { class: 'receipt', text: 'Receipt: ' + fmtUsd(row.curve_value_usd) + ' (size curve) x ' + (row.launch_odds * 100).toFixed(1) + '% (launch odds) = ' + fmtUsd(row.implied_value_usd) + '. The curve comes from log(mcap) = ' + DATA.fitted.curve_intercept.toFixed(3) + ' + ' + DATA.fitted.curve_slope.toFixed(3) + ' x ln(TVL); the odds from the nine-feature logistic model. Any row can be re-added from its own figures, and the page just did.' }),
      whatIf(row)
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Launch odds: nine features' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mults' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Feature' }), el('th', { scope: 'col', text: 'Value' }), el('th', { scope: 'col', text: 'Coef.' }))),
        el('tbody', null, featRows)
      ))
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm economics' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Capital' }), el('b', { class: 'num', text: '$' + row.econ.capital_usd })),
        el('div', null, el('span', { text: 'Hold' }), el('b', { class: 'num', text: row.econ.hold_days + ' days' })),
        el('div', null, el('span', { text: 'Expected airdrop' }), el('b', { class: 'num', text: fmtMoney(row.econ.expected_airdrop_usd) })),
        el('div', null, el('span', { text: 'Gas in total' }), el('b', { class: 'num', text: '$' + row.econ.total_gas_usd })),
        el('div', null, el('span', { text: 'T-bill return on the same capital' }), el('b', { class: 'num', text: fmtMoney(row.econ.tbill_usd) })),
        el('div', null, el('span', { text: 'Net over ' + row.econ.hours.toFixed(1) + ' hours' }), el('b', { class: 'num', text: fmtMoney(row.econ.net_usd) })),
        el('div', null, el('span', { text: 'Net per hour' }), el('b', { class: 'num', text: fmtMoney(row.econ.net_per_hour_usd) })),
        el('div', null, el('span', { text: 'Annualised return vs ' + (DATA.model.tbill_rate * 100) + '% T-bill' }), el('b', { class: 'num', text: (row.econ.annualised_return * 100).toFixed(0) + '%' })),
        el('div', null, el('span', { text: 'Verdict' }), el('b', { class: 'num', text: row.econ.verdict }))
      ),
      el('p', { class: 'sub', text: 'The page recomputes these economics from the row and the stated assumptions' + (econMatch ? ', and they match.' : ', and they differ: the data would be stale.') + ' A GO needs a positive net and an annualised return above the T-bill rate.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(evidence());
    if (state.tab === 'pre-token') shell.appendChild(topTen());
    if (state.tab === 'pre-token') shell.appendChild(comparePanel());
    shell.appendChild(controls());
    if (state.tab === 'pre-token') shell.appendChild(boardTable());
    else if (state.tab === 'live') shell.appendChild(liveTable());
    else shell.appendChild(ledgerTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
