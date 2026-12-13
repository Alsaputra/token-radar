// The value model's own walk-forward score, computed on the snapshot at build time.
//
// The radar prices protocols that have no token. It must also say how well that price would have
// done on protocols that do, so every live-token row is priced from the OTHER live rows only: the
// same winsorised, shrunk category multiple, the same maturity and growth terms, the same range.
// The error is the factor by which the estimate missed the market cap the row actually carried.
// Nothing is invented: every live row is held out once, and the figures below are the distribution
// of those misses plus the share of rows whose real market cap fell inside the printed range.

import type { SnapshotProtocol } from './types.ts';
import { ageDays, isPreToken, median, quantile } from './fit.ts';
import { MIN_PEERS, PEER_PRIOR, WINSOR } from './peers.ts';

const DAY_MS = 86_400_000;

/** How one live row's price was checked. */
export interface WalkForwardRow {
  slug: string;
  miss: number;
  inside: boolean;
}

/** The value model's held-out figures. */
export interface WalkForward {
  n: number;
  /** Median factor by which the estimate missed the market cap, either direction. */
  miss_median: number;
  /** The 75th percentile miss factor: three quarters of rows did better than this. */
  miss_p75: number;
  /** Share of rows the estimate came within a factor of two of. */
  within_2x: number;
  /** Share of rows whose real market cap fell inside the printed low-to-high range. */
  range_coverage: number;
}

interface Pool {
  multiple: number;
  low: number;
  high: number;
  runway: number;
}

/** A peer group's pooled multiple, interquartile range and runway, winsorised like the model's. */
function pool(rows: SnapshotProtocol[], asOf: string): Pool {
  const ratios = rows.map((p) => p.mcap_usd! / p.tvl_usd);
  const med = median(ratios) ?? 0;
  const lo = med / WINSOR;
  const hi = med * WINSOR;
  let mcap = 0;
  let tvl = 0;
  for (const p of rows) {
    const r = Math.min(hi, Math.max(lo, p.mcap_usd! / p.tvl_usd));
    mcap += r * p.tvl_usd;
    tvl += p.tvl_usd;
  }
  const ages = rows.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  return {
    multiple: tvl > 0 ? mcap / tvl : 0,
    low: quantile(ratios, 0.25) ?? med,
    high: quantile(ratios, 0.75) ?? med,
    runway: median(ages) ?? 365,
  };
}

/**
 * Hold every live row out once and price it from the rest. The terms are the model's own
 * constants, applied in the model's own order, so the miss figure is the score of the shipped
 * rule and not of a research stand-in.
 */
export function walkForward(protocols: SnapshotProtocol[], asOf: string): WalkForward {
  const live = protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const rows: WalkForwardRow[] = [];
  for (const p of live) {
    const others = live.filter((x) => x.slug !== p.slug);
    if (others.length < MIN_PEERS) continue;
    const index = pool(others, asOf);
    const peers = others.filter((x) => (x.category ?? '') === (p.category ?? ''));
    const group = peers.length >= MIN_PEERS ? pool(peers, asOf) : index;
    const w = peers.length >= MIN_PEERS ? peers.length / (peers.length + PEER_PRIOR) : 0;
    const multiple = w * group.multiple + (1 - w) * index.multiple;
    const low = w * group.low + (1 - w) * index.low;
    const high = w * group.high + (1 - w) * index.high;
    const runway = peers.length >= MIN_PEERS ? group.runway : index.runway;
    const age = ageDays(asOf, p.listed_at) ?? 365;
    const maturity = Math.min(1, Math.max(0.35, runway > 0 ? age / runway : 1));
    const growth = Math.min(120, Math.max(-60, p.change_7d ?? 0));
    const growthMult = 1 + (growth / 100) * 0.5;
    const factor = maturity * growthMult;
    const predicted = Math.max(1, p.tvl_usd) * multiple * factor;
    const actual = p.mcap_usd!;
    const miss = predicted >= actual ? predicted / actual : actual / predicted;
    const lo = Math.min(low, multiple) * Math.max(1, p.tvl_usd) * factor;
    const hi = Math.max(high, multiple) * Math.max(1, p.tvl_usd) * factor;
    rows.push({ slug: p.slug, miss, inside: actual >= lo && actual <= hi });
  }
  const misses = rows.map((r) => r.miss).sort((a, b) => a - b);
  return {
    n: rows.length,
    miss_median: median(misses) ?? 1,
    miss_p75: quantile(misses, 0.75) ?? 1,
    within_2x: rows.length ? rows.filter((r) => r.miss <= 2).length / rows.length : 0,
    range_coverage: rows.length ? rows.filter((r) => r.inside).length / rows.length : 0,
  };
}

/** Whole days between two dates, for the page's countdown. */
export function daysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / DAY_MS);
}

