// The two statistical fits the radar runs on, each fitted from the snapshot alone.
//
// The launch odds: a logistic regression over seven features every protocol carries (log TVL,
// seven-day growth, log age on the index, chain breadth, the chain-rarity figure, whether the index
// carries a listing date, and the shrunk launch rate of the protocol's category). It answers "how
// likely is a token to exist for this record", and the radar multiplies its value by it, so a
// protocol whose category never lists a token is priced down rather than ranked on TVL alone.
//
// The launch rate: the share of a category's protocols that already record a token, smoothed by
// `RATE_PRIOR` pseudo-protocols at the index rate, so a category with two rows cannot claim 0% or
// 100% with confidence.
//
// Both carry a held-out score computed here, not quoted: `oddsHoldout` fits on four fifths of the
// rows and scores the fifth it never saw, five times, so the page and the dossier can state what
// the fit was worth on rows it did not train on.

import type { SnapshotProtocol } from './types.ts';

const DAY_MS = 86_400_000;

/** A logistic fit on standardised features. */
export interface OddsFit {
  weights: number[];
  intercept: number;
  mu: number[];
  sd: number[];
  /** The features the coefficients apply to, in order. */
  names: string[];
}

/** One held-out score: the rows scored and the two figures. */
export interface HoldoutScore {
  n: number;
  auc: number;
  brier: number;
  /** Share of held-out rows whose fitted probability fell within 0.2 of the outcome. */
  within_20: number;
}

/** A deterministic hash, so the five folds are the same on every run. */
export function foldOf(slug: string, folds: number): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % folds;
}

/** The middle of a list of numbers (the mean of the two middles when the count is even). */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A sorted list's value at `fraction` through it, clamped into range. */
export function quantile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const at = Math.min(sorted.length - 1, Math.max(0, Math.floor(fraction * sorted.length)));
  return sorted[at]!;
}

/** Whole days from the snapshot date back to a listing date; null when either is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether the row carries the two figures any price basis needs. */
export function hasBoth(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0;
}

const log10 = (v: number): number => Math.log(v) / Math.LN10;

/** A probability held off 0 and 1, so its logit is finite. */
const clampProb = (v: number): number => Math.min(0.999, Math.max(0.001, v));
export const logit = (v: number): number => Math.log(clampProb(v) / (1 - clampProb(v)));

/** How many pseudo-protocols a category's launch rate is smoothed by. */
export const RATE_PRIOR = 6;

/** The share of each category's protocols that already record a token, smoothed toward the index. */
export function launchRates(protocols: SnapshotProtocol[], prior = RATE_PRIOR): Map<string, number> {
  const counts = new Map<string, { live: number; all: number }>();
  for (const p of protocols) {
    const key = p.category ?? '';
    const c = counts.get(key) ?? { live: 0, all: 0 };
    c.all++;
    if (!isPreToken(p)) c.live++;
    counts.set(key, c);
  }
  const lived = [...counts.values()].reduce((s, c) => s + c.live, 0);
  const base = protocols.length === 0 ? 0.5 : lived / protocols.length;
  const rates = new Map<string, number>();
  for (const [key, c] of counts) rates.set(key, (c.live + prior * base) / (c.all + prior));
  return rates;
}

/** How many protocols each chain carries, for the chain-rarity feature. */
export function chainCounts(protocols: SnapshotProtocol[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of protocols) for (const c of p.chains) counts.set(c, (counts.get(c) ?? 0) + 1);
  return counts;
}

/** The features the odds fit reads, in `ODDS_NAMES` order. */
export const ODDS_NAMES = [
  'log10 TVL',
  'seven-day growth',
  'log age on the index',
  'chain breadth',
  'chain rarity',
  'listing date recorded',
  'category launch rate',
] as const;

/**
 * One protocol's raw feature vector: everything the odds model sees. `chainRarity` is the median
 * count of the chains the protocol runs on, so a protocol on two obscure chains reads as rarer
 * than one on Ethereum and Arbitrum.
 */
export function features(p: SnapshotProtocol, asOf: string, rates: Map<string, number>, chains: Map<string, number>): number[] {
  const age = ageDays(asOf, p.listed_at) ?? 365;
  const growth = Math.min(120, Math.max(-60, p.change_7d ?? 0));
  const rarity = p.chains.length > 0 ? (median(p.chains.map((c) => chains.get(c) ?? 1)) ?? 1) : 1;
  return [
    log10(Math.max(1, p.tvl_usd)),
    growth / 100,
    Math.log1p(age) / 10,
    Math.min(10, p.chains.length) / 10,
    Math.log10(Math.max(1, rarity)) / 3,
    p.listed_at === null ? 0 : 1,
    logit(rates.get(p.category ?? '') ?? 0.5) / 3,
  ];
}

/** A logistic fit on standardised features, by batch gradient descent. */
export function fitOdds(X: number[][], y: number[], options: { iters?: number; lr?: number; l2?: number } = {}): OddsFit {
  const n = X.length;
  const d = X[0]?.length ?? 0;
  const iters = options.iters ?? 4000;
  const lr = options.lr ?? 1.2;
  const l2 = options.l2 ?? 2e-3;
  const mu = Array(d).fill(0);
  const sd = Array(d).fill(0);
  for (const row of X) for (let j = 0; j < d; j++) mu[j]! += row[j]! / n;
  for (const row of X) for (let j = 0; j < d; j++) sd[j]! += (row[j]! - mu[j]!) ** 2 / n;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]!) || 1;
  const Z = X.map((row) => row.map((v, j) => (v - mu[j]!) / sd[j]!));
  const weights = Array(d).fill(0);
  let intercept = 0;
  // Each step is the mean gradient, held below 1, so the update is stable at any row count.
  const step = Math.min(0.9, lr);
  for (let it = 0; it < iters; it++) {
    const grad = Array(d).fill(0);
    let g0 = 0;
    for (let i = 0; i < n; i++) {
      let z = intercept;
      for (let j = 0; j < d; j++) z += weights[j]! * Z[i]![j]!;
      const pr = 1 / (1 + Math.exp(-z));
      const e = pr - y[i]!;
      g0 += e;
      for (let j = 0; j < d; j++) grad[j]! += e * Z[i]![j]!;
    }
    intercept -= (step * g0) / n;
    for (let j = 0; j < d; j++) weights[j]! -= step * (grad[j]! / n + l2 * weights[j]!);
  }
  return { weights, intercept, mu, sd, names: [...ODDS_NAMES] };
}

/** The fit's probability that a protocol records a token, from its raw features. */
export function oddsOf(fit: OddsFit, raw: number[]): number {
  let z = fit.intercept;
  for (let j = 0; j < fit.weights.length; j++) z += fit.weights[j]! * ((raw[j]! - fit.mu[j]!) / fit.sd[j]!);
  return 1 / (1 + Math.exp(-z));
}

/** Rank-based AUC of scored pairs, ties averaged. */
function auc(pairs: Array<[number, number]>): number {
  const sorted = pairs.slice().sort((a, b) => a[0] - b[0]);
  let pos = 0;
  let neg = 0;
  let sumPosRanks = 0;
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j < sorted.length && sorted[j]![0] === sorted[i]![0]) j++;
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) {
      if (sorted[k]![1] === 1) {
        sumPosRanks += avgRank;
        pos++;
      } else neg++;
    }
    i = j;
  }
  return pos > 0 && neg > 0 ? (sumPosRanks - (pos * (pos + 1)) / 2) / (pos * neg) : 0.5;
}

/** The held-out score of the odds model: five folds, AUC and Brier on the rows each fit never saw. */
export function oddsHoldout(protocols: SnapshotProtocol[], asOf: string, folds = 5): HoldoutScore {
  const rates = launchRates(protocols);
  const chains = chainCounts(protocols);
  const rows = protocols.map((p) => ({ p, y: isPreToken(p) ? 0 : 1, x: features(p, asOf, rates, chains) }));
  const pairs: Array<[number, number]> = [];
  let brier = 0;
  let within = 0;
  for (let f = 0; f < folds; f++) {
    const train = rows.filter((r) => foldOf(r.p.slug, folds) !== f);
    const test = rows.filter((r) => foldOf(r.p.slug, folds) === f);
    if (train.length < 10 || test.length === 0) continue;
    const fit = fitOdds(train.map((r) => r.x), train.map((r) => r.y));
    for (const r of test) {
      const pr = oddsOf(fit, r.x);
      brier += (pr - r.y) ** 2;
      if (Math.abs(pr - r.y) <= 0.2) within++;
      pairs.push([pr, r.y]);
    }
  }
  return {
    n: pairs.length,
    auc: auc(pairs),
    brier: pairs.length ? brier / pairs.length : 1,
    within_20: pairs.length ? within / pairs.length : 0,
  };
}