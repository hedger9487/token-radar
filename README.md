# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/hedger9487/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/hedger9487/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar (radar-4) ranks 198 pre-token protocols by implied value: a Huber size curve of log market cap on log TVL, fitted on the 128 live-token protocols with a positive recorded market cap, times a 9-feature logistic launch-odds model (5-fold held-out AUC 0.749, Brier 0.204; second split 0.743 / 0.207). Every row carries a bootstrap rank range and implied-value range (100 resamples) and a costed farm plan with a GO/WAIT verdict against a 4.5% T-bill hurdle. All 758 snapshot protocols are accounted for in the ledger: 198 ranked, 144 pre-token set aside with a stated reason, 416 live-token set aside. Every term was held-out tested twice; the placebo (shuffled labels) scores AUC 0.444 and is rejected, and a leakage diagnostic shows the score would read 0.798 if the test labels leaked into the category rates and 0.809 with no held-out test at all — neither is the model's claim. The dashboard adds a Compare-3 table, a What-If tool that recomputes a row live from the fitted coefficients, and an integrity receipt on every detail view. Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
