import { readFileSync } from "node:fs";
const snap = JSON.parse(readFileSync("C:/Users/alstr/makefun/work/tr-kit3/token-radar-01-kit/input/snapshot.json", "utf8"));
const P = snap.protocols;
const isPre = (p) => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
const pre = P.filter(isPre);
const live = P.filter((p) => !isPre(p));
const liveWithMcap = live.filter((p) => p.mcap_usd > 0 && p.tvl_usd > 0);
const byCat = new Map();
for (const p of liveWithMcap) { const c = p.category ?? "null"; if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(p); }
const pct = (a, f) => a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * f)))];
const trivial = new Set(["CEX", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "Anchor BTC", "Bridge", "Cross Chain Bridge", "Stablecoin Wrapper", "Chain"]);
const R = [];
for (const [c, ps] of byCat) {
  if (ps.length < 3) continue;
  const r = ps.map((p) => p.mcap_usd / p.tvl_usd).sort((a, b) => a - b);
  R.push({ cat: c, n: ps.length, p10: pct(r, .1), p25: pct(r, .25), med: pct(r, .5), p75: pct(r, .75), p90: pct(r, .9) });
}
R.sort((a, b) => b.med - a.med);
console.log("cat".padEnd(26), "n".padStart(3), "p10".padStart(7), "p25".padStart(7), "med".padStart(7), "p75".padStart(7), "p90".padStart(7), "  trivial?");
for (const r of R) console.log([r.cat.padEnd(26), String(r.n).padStart(3), r.p10.toFixed(2).padStart(7), r.p25.toFixed(2).padStart(7), r.med.toFixed(2).padStart(7), r.p75.toFixed(2).padStart(7), r.p90.toFixed(2).padStart(7), trivial.has(r.cat) ? "  yes" : ""].join(" "));
const known = new Set(R.map((r) => r.cat));
const cov = pre.filter((p) => known.has(p.category ?? "null") && !trivial.has(p.category ?? ""));
console.log("\npre-token rows with a nontrivial category multiple:", cov.length, "of", pre.length);
