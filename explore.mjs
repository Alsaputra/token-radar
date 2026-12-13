import { readFileSync } from "node:fs";

const snap = JSON.parse(readFileSync(process.argv[2], "utf8"));
const P = snap.protocols;
console.log("as_of", snap.as_of, "floor", snap.floor_usd, "protocols", P.length, "watchlist", snap.watchlist.length);

const isPre = (p) => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
const pre = P.filter(isPre);
console.log("pre-token", pre.length, "live", P.length - pre.length);

const wl = new Set(snap.watchlist);
const cats = {};
for (const p of P) cats[p.category ?? "null"] = (cats[p.category ?? "null"] || 0) + 1;
console.log("categories", JSON.stringify(cats));

const preCats = {};
for (const p of pre) preCats[p.category ?? "null"] = (preCats[p.category ?? "null"] || 0) + 1;
console.log("pre categories", JSON.stringify(preCats));

console.log("\nwatchlist rows:");
for (const slug of snap.watchlist) {
  const p = P.find((x) => x.slug === slug);
  console.log([p.slug, p.name, p.category, p.tvl_usd, p.change_7d, p.listed_at, (p.chains||[]).join("|")].join(" \t"));
}

const ages = pre.map((p) => p.listed_at ? Math.floor((Date.parse(snap.as_of+"T00:00:00Z") - Date.parse(p.listed_at+"T00:00:00Z"))/86400000) : null);
const known = ages.filter((a)=>a!==null);
known.sort((a,b)=>a-b);
const q = (arr, f) => arr[Math.floor(arr.length*f)];
console.log("\nage quantiles", {p10:q(known,.1), p50:q(known,.5), p90:q(known,.9), max:known[known.length-1], unknown: ages.filter(a=>a===null).length});

const tvls = pre.map(p=>p.tvl_usd).sort((a,b)=>a-b);
console.log("pre tvl quantiles", {p10:q(tvls,.1), p50:q(tvls,.5), p90:q(tvls,.9), max:tvls[tvls.length-1]});

const grows = pre.map(p=>p.change_7d).filter(v=>v!==null).sort((a,b)=>a-b);
console.log("growth quantiles", {p10:q(grows,.1), p50:q(grows,.5), p90:q(grows,.9), min:grows[0], max:grows[grows.length-1], n:grows.length, nulls: pre.length-grows.length});
