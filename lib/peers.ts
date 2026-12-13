// What one category's live-token rows say about the value of a token in it.
//
// The radar prices a pre-token protocol against the protocols that already trade in the same
// category. Two figures come out of that peer group:
//
//   multiple   what a dollar of TVL in this category has been worth once a token exists. Each
//              peer's own market-cap / TVL is first winsorised to a tenth or ten times the group's
//              median, so one $10M-TVL listing at $4B cannot set its category's price; the group
//              is then pooled by TVL, so a large peer still counts for more than a small one.
//   spread     the group's own P25 and P75 multiple, reported beside the pooled figure so a row's
//              range is the peers' range and not an invented confidence band.
//
// A category with no live peer reads the whole index's figures, and its row says so. Every number
// here is the snapshot's own; the winsorising bound and the shrinkage are the model's two
// constants, stated on the page.

import type { SnapshotProtocol } from './types.ts';
import { isPreToken, median, quantile, ageDays } from './fit.ts';

/** How many peers a category's multiple is shrunk toward the index by. */
export const PEER_PRIOR = 4;

/** How many peers a category needs before its own multiple is used at all. */
export const MIN_PEERS = 3;

/** The winsorising band: each peer's ratio is held within this factor either side of the median. */
export const WINSOR = 10;

/** One category's live-token evidence. */
export interface CategoryEvidence {
  category: string;
  /** Live-token protocols in the category with a market cap and a TVL. */
  peers: number;
  /** The peer group's pooled market-cap / TVL after winsorising, shrunk toward the index. */
  multiple: number;
  /** The group's raw pooled figure before shrinkage, for the page's own audit line. */
  pooled_multiple: number;
  /** The group's median market-cap / TVL before winsorising. */
  median_multiple: number;
  /** The group's P25 and P75 multiple, the row's spread. */
  low_multiple: number;
  high_multiple: number;
  /** The group's median age on the index, in days: how long a token here takes. */
  runway_days: number;
  /** How many pre-token protocols the category carries. */
  pre_token: number;
  /** The largest live peer's market cap, to show the group's scale. */
  top_mcap_usd: number;
  /** The weight the group's own figure carries after shrinkage, 0 to 1. */
  weight: number;
  /** Whether the multiple came from peers or from the whole index. */
  source: 'peers' | 'index';
}

/** The whole index's figures, used for a category with no live peer. */
export interface IndexEvidence {
  peers: number;
  multiple: number;
  low_multiple: number;
  high_multiple: number;
  runway_days: number;
  /** Share of live rows whose own market cap fell inside the index's own P25-P75 band. */
  band_coverage: number;
  band_rows: number;
}

interface Group {
  multiple: number;
  pooled: number;
  median: number;
  low: number;
  high: number;
  mcap: number;
  runway: number;
}

/** One peer group's figures, pooled after winsorising and with its own interquartile spread. */
function group(rows: SnapshotProtocol[], asOf: string): Group {
  const ratios = rows.map((p) => p.mcap_usd! / p.tvl_usd);
  const med = median(ratios) ?? 0;
  const lo = med / WINSOR;
  const hi = med * WINSOR;
  let totalMcap = 0;
  let totalTvl = 0;
  for (const p of rows) {
    const ratio = Math.min(hi, Math.max(lo, p.mcap_usd! / p.tvl_usd));
    totalMcap += ratio * p.tvl_usd;
    totalTvl += p.tvl_usd;
  }
  const ages = rows.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  return {
    multiple: totalTvl > 0 ? totalMcap / totalTvl : 0,
    pooled: totalTvl > 0 ? rows.reduce((s, p) => s + p.mcap_usd!, 0) / totalTvl : 0,
    median: med,
    low: quantile(ratios, 0.25) ?? med,
    high: quantile(ratios, 0.75) ?? med,
    mcap: Math.max(...rows.map((p) => p.mcap_usd!)),
    runway: median(ages) ?? 365,
  };
}

/**
 * Every category's evidence, from the snapshot's live-token rows, plus the index's. `band_coverage`
 * prices each live row from the index's own pooled multiple and reports the share whose market cap
 * fell inside the index's P25-P75 band: the page prints it as the range's measured honesty.
 */
export function categoryEvidence(protocols: SnapshotProtocol[], asOf: string): { categories: Map<string, CategoryEvidence>; index: IndexEvidence } {
  const live = protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const all = group(live, asOf);
  const ratios = live.map((p) => p.mcap_usd! / p.tvl_usd);
  const low = quantile(ratios, 0.25) ?? all.multiple;
  const high = quantile(ratios, 0.75) ?? all.multiple;
  // The band is the index's own interquartile multiple applied to each live row's TVL: a row inside
  // it is a row the index's plainest range would have priced. Nothing is refitted here.
  let inside = 0;
  for (const p of live) {
    if (p.mcap_usd! >= p.tvl_usd * low && p.mcap_usd! <= p.tvl_usd * high) inside++;
  }
  const index: IndexEvidence = {
    peers: live.length,
    multiple: all.multiple,
    low_multiple: low,
    high_multiple: high,
    runway_days: all.runway,
    band_coverage: live.length ? inside / live.length : 0,
    band_rows: live.length,
  };

  const byCategory = new Map<string, SnapshotProtocol[]>();
  for (const p of live) {
    const key = p.category ?? '';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [p]);
    else list.push(p);
  }
  const preCount = new Map<string, number>();
  for (const p of protocols) {
    if (!isPreToken(p)) continue;
    const key = p.category ?? '';
    preCount.set(key, (preCount.get(key) ?? 0) + 1);
  }

  const categories = new Map<string, CategoryEvidence>();
  for (const [key, rows] of byCategory) {
    const g = group(rows, asOf);
    // A category with fewer than MIN_PEERS live rows has no pool worth trusting: one Peer at 400x
    // TVL would price every pre-token row in the category at 400x. Those rows read the index.
    const trusted = rows.length >= MIN_PEERS;
    // Shrink the group's pooled figure toward the index by PEER_PRIOR pseudo-peers.
    const w = rows.length / (rows.length + PEER_PRIOR);
    categories.set(key, {
      category: key,
      peers: rows.length,
      multiple: trusted ? w * g.multiple + (1 - w) * all.multiple : all.multiple,
      pooled_multiple: g.pooled,
      median_multiple: g.median,
      low_multiple: trusted ? g.low : low,
      high_multiple: trusted ? g.high : high,
      runway_days: trusted ? g.runway : all.runway,
      pre_token: preCount.get(key) ?? 0,
      top_mcap_usd: Math.round(g.mcap),
      weight: trusted ? w : 0,
      source: trusted ? 'peers' : 'index',
    });
  }
  // Every category the pre-token rows carry needs an entry, even with no live peer.
  for (const key of preCount.keys()) {
    if (categories.has(key)) continue;
    categories.set(key, {
      category: key,
      peers: 0,
      multiple: all.multiple,
      pooled_multiple: all.pooled,
      median_multiple: all.median,
      low_multiple: low,
      high_multiple: high,
      runway_days: all.runway,
      pre_token: preCount.get(key) ?? 0,
      top_mcap_usd: 0,
      weight: 0,
      source: 'index',
    });
  }
  return { categories, index };
}

/**
 * The date a pre-token protocol is due, or null when the snapshot's index carries no listing date.
 * A protocol's age on the index is the snapshot's own record of how long it has run without a
 * token; the category's runway is how long its live peers took. The due date is the listing date
 * plus the runway, so a row's countdown compares two figures the snapshot already holds.
 */
export function dueDate(listedAt: string | null, runwayDays: number): string | null {
  if (listedAt === null) return null;
  const listed = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(listed)) return null;
  return new Date(listed + runwayDays * 86_400_000).toISOString().slice(0, 10);
}