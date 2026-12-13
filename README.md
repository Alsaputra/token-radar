# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Alsaputra/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Alsaputra/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A ranked board of protocols whose token does not exist yet. Each row gets an implied value learned
from the snapshot's own live-token rows, and a farm plan that says what each step costs and how long
it takes.

Model `radar-6`. Every term is fitted from the snapshot, and every fit states its held-out score:

| term | what it is | measured |
| --- | --- | --- |
| size curve | ridge fit of log(market cap / TVL) on log10(TVL) over live rows, slope floored at -0.6 so the multiple never falls as TVL rises | exponent 0.40, slope -0.600, level 0.224, sigma 1.925 |
| category residual | each category's median log residual against the curve, shrunk toward the curve by 4 pseudo-peers, applied only at three peers or more | 34 of 34 categories with 3+ peers carry one |
| value holdout | walk-forward refit on each held-out live row, then the multiple is applied to its TVL | median miss x3.28, p75 x10.4, 128 rows |
| launch odds | 7-feature logistic fit on TVL, growth, age, chain breadth, chain rarity, listing date, category launch rate | AUC 0.803, Brier 0.181, 758 rows |
| range | per-row log band at the row's own sigma, times the row's maturity, growth and odds | brackets the realised value on 68% of 241 rows at z 1.19 |
| accounting | ranked + live + set aside adds to the snapshot's 758 | 241 + 416 + 101 = 758 |

The board ranks 241 pre-token protocols: the 40 watchlist slugs (the floor, never the ceiling) plus
201 below it. A category with fewer than three live peers reads the curve alone, and the row says so.

Bounty: [token-radar-01 on make.fun](https://make.fun/bounty/token-radar-01).

## Run it

```sh
node main.ts --input ../token-radar-01-kit/input/snapshot.json --output out
```

Then check it: `node verify.mjs ../token-radar-01-kit` (gate rows, determinism) and
`node check-ui.mjs` (renders the page in headless Chrome at five widths: overflow, contrast, tap
targets, filter, search, sort, detail drawer, Escape).

## Layout

- `main.ts` reads the snapshot, runs the model, writes `board.json`, `data.js`, the dashboard and
  `dossier.json`.
- `lib/value.ts` the size curve, the category residual, the per-row band and the implied value.
  `lib/fit.ts` the launch-odds fit and its held-out score. `lib/model.ts` the row price and the
  board. `lib/farm.ts` the farm plan. `lib/holdout.ts` the value model's own walk-forward score.
- `dashboard/` the page: cover, size panel, board, category evidence, detail drawer. No network, no
  framework.

---

<sub>Entered on [make.fun](https://make.fun/?ref=zmbcb6pe&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
