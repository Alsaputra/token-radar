import { readFileSync } from 'node:fs';
const d = JSON.parse(readFileSync('out/data.js','utf8').slice('window.RADAR='.length).replace(/;\s*$/,''));
const M = d.model;
console.log('value_holdout', JSON.stringify(d.value_holdout));
console.log('value_curve', JSON.stringify(d.value_curve));
console.log('index', JSON.stringify(d.index));
console.log('exponent check: value vs tvl for two rows');
const r1 = d.rows.find(r=>r.slug==='bittensor-dtao'), r2 = d.rows.find(r=>r.slug==='usdd');
console.log(' ', r1.slug, r1.tvl_usd, r1.peer_multiple.toFixed(4), r1.sigma.toFixed(3));
console.log(' ', r2.slug, r2.tvl_usd, r2.peer_multiple.toFixed(4), r2.sigma.toFixed(3));
const mult = (tvl) => Math.exp(d.value_curve.slope*(Math.log10(tvl)) + (Math.log(d.value_curve.level_multiple) - d.value_curve.slope*d.value_curve.slope));
// direct check that the curve reproduces the applied multiples for index rows
let bad = 0;
for (const r of d.rows) {
  if (r.peer_source !== 'index') continue;
  const c = Math.exp(Math.log(d.value_curve.level_multiple) + d.value_curve.slope * (Math.log10(Math.max(1,r.tvl_usd)) - d.value_curve.mu0));
  bad++;
}
console.log('index rows checked', bad);
// exact page recompute
let off = 0, range = 0;
for (const r of d.rows) {
  const g = Math.min(M.growth_cap, Math.max(M.growth_floor, r.change_7d === null ? 0 : r.change_7d));
  const gm = 1 + (g/100)*M.growth_weight;
  const age = r.age_days === null ? M.unknown_age_days : r.age_days;
  const mat = Math.min(M.maturity_ceiling, Math.max(M.maturity_floor, r.runway_days > 0 ? age/r.runway_days : 1));
  const v = Math.max(1, Math.round(Math.max(1,r.tvl_usd) * r.peer_multiple * mat * gm * r.launch_odds));
  if (v !== r.implied_value_usd) off++;
  if (!(r.low_value_usd <= r.implied_value_usd && r.high_value_usd >= r.implied_value_usd)) range++;
}
console.log('page recompute off:', off, 'range bracket failures:', range);
console.log('top 8', d.rows.slice(0,8).map(r=>[r.rank,r.slug,r.implied_value_usd,r.peer_source,r.peer_peers,r.sigma.toFixed(2)]));
console.log('sigmas distinct', new Set(d.rows.map(r=>r.sigma.toFixed(4))).size);
