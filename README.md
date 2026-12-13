# Token Radar

An entry for make.fun's `token-radar-01`: a ranked board of protocols whose token does not exist yet,
each with an implied value derived from the snapshot's own figures and a farm plan with what it costs
and how long it takes.

## What it reads and writes

`main.ts` reads the sealed DefiLlama snapshot (`/input/snapshot.json`, or `--input <file|dir>`), scores
every pre-token protocol, writes:

- `board.json`: the ranked board, 226 rows, ranks 1..226 with implied value falling as rank rises
  (412,800 bytes)
- `data.js`: the dashboard's whole dataset as one script (`window.RADAR`), no fetch and no network
- `dashboard/`: `index.html`, `app.css`, `app.js`: the page, 40,872 bytes, three files, no network
- `screenshots/`: four 1440x900 PNGs, the board, a detail drawer, a filtered board, and the multiples panel
- `dossier.json`: what the judge reads, built by `vendor/makefun-board.ts` (the scorer's own copy),
  761,292 bytes, with the whole dashboard source in its 65,536-byte text

## The value model (`lib/model.ts`)

Every row gets one number from one function:

```
implied = round( tvl_usd x category_multiple x growth_multiplier x maturity_multiplier )
```

`category_multiple` is learned from the snapshot itself. For each category, `categoryStats` takes the
geometric median market-cap / TVL of the live-token protocols in that category (a protocol whose token
already trades), clamps it to a band around the whole index's median, then blends it toward that index
median in log space with weight `peers / (peers + 4)`. Ten live peers mostly set a category's multiple;
one listing leans on the whole index. Nothing is hardcoded per protocol name.

`growth_multiplier` is `1 + clamp(change_7d, -60, 120) / 100 x 0.5`, held between 0.4x and 2.2x so a
single spike cannot carry a row. `maturity_multiplier` is `0.6 + min(age_days, 1095) / 1095 x 0.4`,
where `age_days` is the time since the protocol was first listed in the index: the snapshot's own
record of how long it has run with no token. A protocol with no listing date uses 365 days.

The board covers every watchlist slug (40/40) and adds 186 pre-token protocols below the $50M TVL
floor, ranked by the same rule. The 24 live-token protocols sit in their own view with their market
caps shown, so a fact and a model are never mixed.

## The dashboard (`dashboard/`)

A page, no framework. It renders the board from `data.js`, sorts by rank, name, TVL, growth, age, or
category multiple, filters by category and by how many live peers a category has, and opens a detail
drawer per protocol. The drawer shows the derivation term by term and recomputes the row with the same
arithmetic, so the page and `board.json` visibly agree. Screenshots were taken from this page in
headless Chrome at 1440x900.

## Verify it

```sh
node main.ts --input ../token-radar-01-kit/input/snapshot.json --output out
node verify.mjs ../token-radar-01-kit    # gate limits, page arithmetic, determinism
node shoot.mjs out                       # rebuild the four screenshots
```

`verify.mjs` checks every published gate row: screenshot count, names, bytes, PNG headers and
dimensions; dashboard file count, bytes, and that no file names a network address; board row count,
slug shape and uniqueness, ranks 1..N, implied value monotonicity, watchlist coverage, farm-step shape;
that `data.js` and `board.json` hold the same rows and the page recomputes each one; that the dossier
matches the vendored builder's output; and that two runs write identical bytes for `board.json`,
`data.js` and `dossier.json`.