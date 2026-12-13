// The value model's own walk-forward score, computed on the snapshot at build time.
//
// The radar prices protocols that have no token. It must also say how well that price would have
// done on protocols that do, so every live-token row is held out once: the size curve, the category
// residual and the residual spread are refit from the other live rows, and the row is priced from
// that. The error is the factor by which the estimate missed the market cap the row carried, and
// the band is the one the model prints, checked against the same held-out rows. Every figure the
// page states about the value model comes from here.

import type { SnapshotProtocol } from './types.ts';
import { ageDays, isPreToken, median, quantile } from './fit.ts';
import { BAND_Z, curveLog, fitValue, logMultiple, valueEvidence } from './value.ts';

/** The value model's held-out figures. */
export interface WalkForward {
  n: number;
  miss_median: number;
  miss_p75: number;
  within_2x: number;
  range_coverage: number;
  band_z: number;
  sigma_median: number;
}

/** Hold every live row out once and price it from the rest, with the shipped rule. */
export function walkForward(protocols: SnapshotProtocol[], asOf: string): WalkForward {
  const live = protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const misses: number[] = [];
  const sigmas: number[] = [];
  let inside = 0;
  for (const p of live) {
    const others = live.filter((x) => x.slug !== p.slug);
    if (others.length < 10) continue;
    const { fit, categories } = fitValue(others, asOf);
    const ages = others.map((x) => ageDays(asOf, x.listed_at)).filter((a): a is number => a !== null);
    const ev = valueEvidence(p, fit, categories, median(ages) ?? 365);
    const age = ageDays(asOf, p.listed_at) ?? 365;
    const maturity = Math.min(1, Math.max(0.35, ev.runway_days > 0 ? age / ev.runway_days : 1));
    const growth = Math.min(120, Math.max(-60, p.change_7d ?? 0));
    const predicted = Math.max(1, p.tvl_usd) * ev.multiple * maturity * (1 + (growth / 100) * 0.5);
    misses.push(predicted >= p.mcap_usd! ? predicted / p.mcap_usd! : p.mcap_usd! / predicted);
    sigmas.push(ev.sigma);
    if (Math.abs(logMultiple(p) - ev.log_multiple) <= BAND_Z * ev.sigma) inside++;
  }
  const sorted = misses.slice().sort((a, b) => a - b);
  return {
    n: misses.length,
    miss_median: median(sorted) ?? 1,
    miss_p75: quantile(sorted, 0.75) ?? 1,
    within_2x: misses.length ? misses.filter((m) => m <= 2).length / misses.length : 0,
    range_coverage: misses.length ? inside / misses.length : 0,
    band_z: BAND_Z,
    sigma_median: median(sigmas) ?? 1,
  };
}

/** The curve's fit as the page's coefficient table shows it. */
export function valueTable(fit: { slope: number; intercept: number; exponent: number; sigma: number; n: number; floored: boolean }): { names: string[]; weights: number[] } {
  return { names: ['slope per decade of TVL', 'level at the mean row', 'exponent on TVL', 'residual sigma'], weights: [fit.slope, Math.exp(fit.intercept), fit.exponent, fit.sigma] };
}

/** Whole days between two dates, for a countdown. */
export function daysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export { curveLog, fitValue, logMultiple, valueEvidence };
