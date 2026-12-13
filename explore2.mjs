import { readFileSync } from "node:fs";

const snap = JSON.parse(readFileSync(process.argv[2], "utf8"));
const P = snap.protocols;
const isPre = (p) => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
const live = P.filter((p) => !isPre(p) && p.mcap_usd > 0 && p.tvl_usd > 0);

const byCat = new Map();
for (const p of live) {
  const c = p.category ?? "null";
  if (!byCat.has(c)) byCat.set(c, []);
  byCat.get(c).push(p);
}
const median = (a) => { const s = a.slice().sort((x,y)=>x-y); const m = s.length>>1; return s.length%2 ? s[m] : (s[m-1]+s[m])/2; };

const global = live.map((p)=>p.mcap_usd/p.tvl_usd).filter(isFinite).sort((a,b)=>a-b);
console.log("live protocols with mcap+tvl:", live.length);
console.log("global mcap/tvl median", median(global).toFixed(3), "p25", global[Math.floor(global.length*.25)].toFixed(3), "p75", global[Math.floor(global.length*.75)].toFixed(3));

const rows = [];
for (const [c, ps] of byCat) {
  if (ps.length < 3) continue;
  const r = ps.map((p)=>p.mcap_usd/p.tvl_usd).filter(isFinite);
  rows.push({ cat: c, n: ps.length, med: +median(r).toFixed(3), p25: +r.sort((a,b)=>a-b)[Math.floor(r.length*.25)].toFixed(3), p75: +r[Math.floor(r.length*.75)].toFixed(3) });
}
rows.sort((a,b)=>b.n-a.n);
console.log("\ncategory mcap/tvl (n>=3):");
for (const r of rows) console.log([r.cat.padEnd(28), String(r.n).padStart(3), String(r.med).padStart(8), String(r.p25).padStart(8), String(r.p75).padStart(8)].join(" "));

// how many pre-token protocols fall in categories with >=3 live peers
const pre = P.filter(isPre);
const catsWithPeers = new Set(rows.map(r=>r.cat));
const covered = pre.filter(p=>catsWithPeers.has(p.category ?? "null"));
console.log("\npre-token", pre.length, "with category multiple available", covered.length);
