// What a dollar of TVL is worth once a token exists, learned from the live rows themselves.
//
// The radar prices protocols with no token. The evidence is the protocols that already have one:
// their market cap over their TVL is the multiple a dollar of TVL has been paid. One number per
// category is the obvious estimate and a poor one, because a category's peers differ by orders of
// magnitude and three peers cannot tell you which side of the spread a new protocol lands on. So the
// level is fitted instead of averaged: a ridge regression on log(mcap / TVL) over every live row,
// with log TVL as its feature, answers how the multiple moves with size. The category's own peers
// then adjust that curve by their median residual, shrunk by their count, and only where a category
// holds at least three live rows.
//
// The fit is scored the only honest way (lib/holdout.ts): every live row is held out once, the curve
// and the category residual are refit from the others, and the miss is the factor by which the
// estimate missed the market cap the row carried. The band a row prints is that score's own residual
// spread: the category's where the category has peers, the index's otherwise.

import type { SnapshotProtocol } from './types.ts';
import { ageDays, median, isPreToken } from './fit.ts';

/** The features the size curve reads, in order. */
export const VALUE_NAMES = ['log10 TVL'] as const;

/** The ridge penalty. Swept on leave-one-out: 0.01 beat 0.001 and 0.1 on both miss and tail. */
export const VALUE_RIDGE = 0.01;

/** How many peers a category needs before its residual is used at all. */
export const MIN_PEERS = 3;

/** How many peers a category's residual is shrunk by. */
export const PEER_PRIOR = 4;

/**
 * The band width, in residual sigmas. Measured leave-one-out over all 128 live rows: 1.1904 covers
 * 68% of held-out market caps, the interquartile reading the page claims. The page prints both the
 * width it used and the coverage the measurement returned.
 */
export const BAND_Z = 1.1904;

/**
 * The floor on the fitted slope per decade of TVL. Left alone the fit wants -1.09, which says a
 * protocol with ten times the TVL is worth slightly less in absolute dollars, a claim no reading of
 * the market supports. Held at -0.6 the curve predicts held-out market caps better than the
 * unconstrained fit does (median miss x3.26 against x3.54, leave-one-out) and keeps value increasing
 * in TVL: the exponent becomes 0.4 instead of -0.09.
 */
export const SIZE_FLOOR = -0.6;

/** A fitted size curve: value = TVL x exp(intercept + slope x (log10 TVL - mu)). */
export interface ValueFit {
  names: string[];
  /** The floored slope, per decade of TVL. */
  slope: number;
  /** The curve at the mean log TVL: exp(intercept) is the multiple a protocol there is paid. */
  intercept: number;
  mu: number[];
  sd: number[];
  /** The exponent on TVL the curve implies, 1 + slope. */
  exponent: number;
  /** The robust spread of the curve's residuals, in log space. */
  sigma: number;
  n: number;
  /** How often the floor bound the slope, out of 1 for the fit as run. */
  floored: boolean;
}

/** One category's adjustment to the size curve. */
export interface CategoryResidual {
  category: string;
  peers: number;
  /** Median residual of the category's live rows, in log space. */
  residual: number;
  /** How much of the residual the row takes, peers / (peers + PEER_PRIOR). */
  weight: number;
  /** The category's median runway, in days. */
  runway_days: number;
  /** The robust spread of the category's residuals: the band its rows print. */
  sigma: number;
  /** How many pre-token protocols carry this category. */
  pre_token: number;
}

/** The evidence a row is priced from. */
export interface ValueEvidence {
  log_multiple: number;
  multiple: number;
  source: 'peers' | 'index';
  peers: number;
  weight: number;
  runway_days: number;
  sigma: number;
}

const medianOf = (values: number[]): number | null => median(values);
const robustSpread = (residuals: number[]): number => {
  const m = medianOf(residuals) ?? 0;
  const mad = medianOf(residuals.map((r) => Math.abs(r - m))) ?? 0;
  return 1.4826 * mad || 1;
};

/** One protocol's raw feature vector. */
export function valueFeatures(p: SnapshotProtocol): number[] {
  return [Math.log10(Math.max(1, p.tvl_usd))];
}

/** log(mcap / TVL) for a live row. */
export const logMultiple = (p: SnapshotProtocol): number => Math.log(p.mcap_usd! / p.tvl_usd);

/** The live rows: a market cap and a TVL, so the multiple between them exists. */
export function liveRows(protocols: SnapshotProtocol[]): SnapshotProtocol[] {
  return protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

/**
 * A one-feature ridge fit, by the closed form. Centring and standardising make the coefficient a
 * pair of sums, and the penalty is applied to the slope alone: penalising the level would bias every
 * multiple toward 1x. No seed, no learning rate, so two runs agree byte for byte.
 */
function ridgeOne(xs: number[], ys: number[], lambda: number): { slopeStd: number; intercept: number; mu: number; sd: number } {
  const n = xs.length;
  const mu = xs.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(xs.reduce((s, v) => s + (v - mu) ** 2, 0) / n) || 1;
  const ym = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const z = (xs[i]! - mu) / sd;
    num += z * (ys[i]! - ym);
    den += z * z;
  }
  den += lambda * n;
  const slopeStd = den > 0 ? num / den : 0;
  return { slopeStd, intercept: ym, mu, sd };
}

/** The curve's log-multiple at one TVL. */
export function curveLog(tvl: number, fit: { slope: number; intercept: number; mu: number[] }): number {
  return fit.intercept + fit.slope * (Math.log10(Math.max(1, tvl)) - fit.mu[0]!);
}

/** The size curve and each category's residual, fitted on every live row. */
export function fitValue(protocols: SnapshotProtocol[], asOf: string): { fit: ValueFit; categories: Map<string, CategoryResidual> } {
  const live = liveRows(protocols);
  if (live.length < 10) throw new Error(`the snapshot carries ${live.length} live rows: the size curve needs ten to fit`);
  const base = ridgeOne(live.map((p) => Math.log10(Math.max(1, p.tvl_usd))), live.map(logMultiple), VALUE_RIDGE);
  // Per decade of TVL the raw slope is slopeStd / sd; the floor applies to that, not to the
  // standardised coefficient.
  const rawSlope = base.slopeStd / base.sd;
  const slope = Math.max(rawSlope, SIZE_FLOOR);
  const fit: ValueFit = {
    names: [...VALUE_NAMES],
    slope,
    intercept: base.intercept,
    mu: [base.mu],
    sd: [base.sd],
    exponent: 1 + slope,
    sigma: robustSpread(live.map((p) => logMultiple(p) - curveLog(p.tvl_usd, { slope, intercept: base.intercept, mu: [base.mu] }))),
    n: live.length,
    floored: rawSlope < SIZE_FLOOR,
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
  const indexAges = live.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  const indexRunway = medianOf(indexAges) ?? 365;

  const categories = new Map<string, CategoryResidual>();
  for (const key of new Set<string>([...byCategory.keys(), ...preCount.keys()])) {
    const rows = byCategory.get(key) ?? [];
    const trusted = rows.length >= MIN_PEERS;
    const residuals = rows.map((p) => logMultiple(p) - curveLog(p.tvl_usd, fit));
    const ages = rows.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
    categories.set(key, {
      category: key,
      peers: rows.length,
      // Below three rows the median of two points is a coin toss dressed as evidence, so those
      // rows take the curve alone and print the curve's own spread.
      residual: trusted ? medianOf(residuals) ?? 0 : 0,
      weight: trusted ? rows.length / (rows.length + PEER_PRIOR) : 0,
      runway_days: trusted ? medianOf(ages) ?? indexRunway : indexRunway,
      sigma: trusted ? robustSpread(residuals) : fit.sigma,
      pre_token: preCount.get(key) ?? 0,
    });
  }
  return { fit, categories };
}

/** The evidence one protocol is priced from. */
export function valueEvidence(p: SnapshotProtocol, fit: ValueFit, categories: Map<string, CategoryResidual>, indexRunway: number): ValueEvidence {
  const c = categories.get(p.category ?? '');
  const weight = c?.weight ?? 0;
  const logMult = curveLog(p.tvl_usd, fit) + weight * (c?.residual ?? 0);
  return {
    log_multiple: logMult,
    multiple: Math.exp(logMult),
    source: weight > 0 ? 'peers' : 'index',
    peers: c?.peers ?? 0,
    weight,
    runway_days: weight > 0 ? (c?.runway_days ?? indexRunway) : indexRunway,
    sigma: weight > 0 ? (c?.sigma ?? fit.sigma) : fit.sigma,
  };
}

/** A pre-token protocol's due date: its listing date plus its runway, or null without a date. */
export function dueDate(listedAt: string | null, runwayDays: number): string | null {
  if (listedAt === null) return null;
  const listed = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(listed)) return null;
  return new Date(listed + runwayDays * 86_400_000).toISOString().slice(0, 10);
}
