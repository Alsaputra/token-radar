import { readFileSync } from "node:fs";
const d = JSON.parse(readFileSync("out/data.js", "utf8").slice("window.RADAR=".length).replace(/;\s*$/, ""));
console.log("index multiple", d.index_multiple);
for (const c of d.categories.slice(0, 25)) console.log([c.category.padEnd(26), String(c.peers).padStart(3), String(c.median_multiple).padStart(7), String(c.multiple).padStart(6), c.confidence.padEnd(6), String(c.top_multiple).padStart(8)].join(" "));

const snap = JSON.parse(readFileSync("../tr-kit3/token-radar-01-kit/input/snapshot.json", "utf8"));
const live = snap.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
const rc = live.filter((p) => p.category === "Risk Curators");
console.log("\nRisk Curators live peers:");
for (const p of rc) console.log(p.slug, p.name, "tvl", p.tvl_usd, "mcap", p.mcap_usd, "ratio", (p.mcap_usd / p.tvl_usd).toFixed(2));
const ratios = live.map((p) => p.mcap_usd / p.tvl_usd).sort((a, b) => a - b);
console.log("\nindex ratio quantiles", [0, .05, .1, .25, .5, .75, .9, 1].map((f) => ratios[Math.min(ratios.length - 1, Math.floor(f * ratios.length))]?.toFixed(2)).join(" ")); 
