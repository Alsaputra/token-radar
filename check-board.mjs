import { readFileSync } from "node:fs";
const b = JSON.parse(readFileSync("out/board.json", "utf8"));
const rows = b.rows;
console.log("rows", rows.length, "top implied", rows[0].implied_value_usd, "bottom", rows[rows.length - 1].implied_value_usd);
const distinct = new Set(rows.map((r) => r.implied_value_usd)).size;
console.log("distinct implied values", distinct);
console.log("\ntop 15:");
for (const r of rows.slice(0, 15)) {
  console.log([
    String(r.rank).padStart(3),
    r.slug.padEnd(28).slice(0, 28),
    r.category?.padEnd(20).slice(0, 20),
    ("tvl $" + (r.tvl_usd / 1e6).toFixed(0) + "M").padStart(14),
    ("7d " + (r.change_7d === null ? "n/a" : r.change_7d.toFixed(1) + "%")).padStart(12),
    ("age " + r.age_days).padStart(10),
    ("mult " + r.model.category_multiple).padStart(10),
    ("n " + r.model.category_peers).padStart(5),
    ("$" + r.implied_value_usd).padStart(14),
  ].join(" "));
}
const cats = {};
for (const r of rows) cats[r.category ?? "null"] = (cats[r.category ?? "null"] || 0) + 1;
console.log("\ncategory counts in board:", JSON.stringify(Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 12)));
console.log("\nwatchlist ranks:", rows.filter((r) => r.rank <= 40 || ["aave","uniswap"].includes(r.slug)).length);
const wl = JSON.parse(readFileSync("../tr-kit3/token-radar-01-kit/input/snapshot.json", "utf8")).watchlist;
const wlRows = rows.filter((r) => wl.includes(r.slug)).sort((a, b) => a.rank - b.rank);
console.log("watchlist rank range", wlRows[0].rank, "..", wlRows[wlRows.length - 1].rank);
console.log("top watchlist rows:", wlRows.slice(0, 6).map((r) => r.slug + "@" + r.rank).join(", "));
console.log("step lengths", Math.min(...rows.flatMap((r) => r.farm_steps.map((s) => s.length))), Math.max(...rows.flatMap((r) => r.farm_steps.map((s) => s.length))), "counts", [...new Set(rows.map((r) => r.farm_steps.length))]);
