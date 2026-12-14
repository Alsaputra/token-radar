// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and the
// pre-token protocols below the floor, ranked by the same rule. A protocol is pre-token when its
// index entry records no token: no market cap, no CoinGecko id, no symbol.
//
// The implied value is what a token in the protocol's own category would be worth, discounted three
// ways:
//
//   value      a size curve on the snapshot's live-token rows (lib/value.ts): a ridge regression of
//              log(mcap / TVL) on log TVL, plus the category's own median residual, shrunk by the
//              peer count and used only where the category holds three or more live rows. Every
//              live row was held out once to score it (lib/holdout.ts), and the band is that score's
//              own residual spread, not a guess.
//   maturity   clamp(age / runway, 0.35, 1): how far this protocol is along its category's runway
//   growth     1 + (this protocol's seven-day growth, clamped to -60..120, x 0.5)
//   odds       the logistic fit's chance the record ever carries a token (lib/fit.ts), the factor
//              that keeps a category which never lists tokens from being ranked on TVL alone
//   implied    max(1, round(tvl_usd x multiple x maturity x growth x odds))
//
// No protocol name is special-cased, and no coefficient is hand-written: both fits are solved here
// on the snapshot at build time, and both state their held-out score.

import type { Snapshot, SnapshotProtocol } from './types.ts';
import { ageDays, chainCounts, features, fitOdds, isPreToken, launchRates, median, oddsHoldout, oddsOf, type HoldoutScore } from './fit.ts';
import { BAND_Z, MIN_PEERS, PEER_PRIOR, VALUE_RIDGE, curveLog, dueDate, fitValue, valueEvidence, type CategoryResidual, type ValueEvidence, type ValueFit } from './value.ts';
import { walkForward, type WalkForward } from './holdout.ts';
import { farmSteps, stepText, farmPayoff, type FarmStep, type FarmCost, type Verdict } from './farm.ts';
import { liveRows, LIVE_ROWS, type LiveRow } from './live.ts';

/** The maturity band and the growth weight, stated on the page. */
export interface ModelConstants {
  maturity_floor: number;
  maturity_ceiling: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  unknown_age_days: number;
  peer_prior: number;
  min_peers: number;
  ridge: number;
  band_z: number;
}

export const MODEL: ModelConstants = {
  maturity_floor: 0.35,
  maturity_ceiling: 1,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  unknown_age_days: 365,
  peer_prior: PEER_PRIOR,
  min_peers: MIN_PEERS,
  ridge: VALUE_RIDGE,
  band_z: BAND_Z,
};

/** The model's version label: the dashboard names it and the dossier quotes it. */
export const MODEL_VERSION = 'radar-6';

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  /** The listing date plus the category's runway, or null when the snapshot has no listing date. */
  due_date: string | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_peers: number;
    peer_source: 'peers' | 'index';
    peer_weight: number;
    runway_days: number;
    maturity: number;
    growth_pct: number;
    growth_multiplier: number;
    launch_odds: number;
    sigma: number;
    low_value_usd: number;
    high_value_usd: number;
  };
  farm_steps: string[];
  /** What the plan costs and what it has to pay back at the board's own multiple. */
  farm: FarmCost & { multiple: number; share: number; claim_usd: number; cover: number; cover_low: number; cover_high: number; verdict: Verdict };
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  due_date: string | null;
  implied_value_usd: number;
  peer_multiple: number;
  peer_peers: number;
  peer_source: 'peers' | 'index';
  peer_weight: number;
  maturity: number;
  runway_days: number;
  growth_pct: number;
  growth_multiplier: number;
  launch_odds: number;
  sigma: number;
  low_value_usd: number;
  high_value_usd: number;
  farm_steps: string[];
  capital_usd: number;
  gas_usd: number;
  weeks: number;
  /** The deposit as a fraction of TVL, and the board's own claim on it in dollars. */
  share: number;
  claim_usd: number;
  /** The claim over the round trip's gas: at 1 or more the board clears its own farm cost. */
  cover: number;
  cover_low: number;
  cover_high: number;
  verdict: Verdict;
}

/** The index's own figures: what the size curve says at the median live row, and its spread. */
export interface IndexEvidence {
  peers: number;
  /** The multiple a live protocol at the median TVL trades at, exp(median log-multiple). */
  multiple: number;
  /** The band the model prints, exp(median log-multiple -/+ BAND_Z x sigma). */
  low_multiple: number;
  high_multiple: number;
  runway_days: number;
  /** Median live TVL, the point on the curve the index multiple is read at. */
  median_tvl_usd: number;
  /** Share of live rows whose own multiple fell inside the printed band, measured. */
  band_coverage: number;
  band_rows: number;
}

/** Everything the dashboard needs: the board, the live set, the value evidence and the fits. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  ranked_size: number;
  live_size: number;
  accounted: number;
  never_ranked: number;
  index: IndexEvidence;
  evidence: HoldoutScore;
  value_holdout: WalkForward;
  /** The value curve, as the page's table shows it. */
  value_curve: { slope: number; level_multiple: number; exponent: number; sigma: number; n: number; floored: boolean };
  odds_names: string[];
  odds_weights: number[];
  rows: RadarRow[];
  live: LiveRow[];
  categories: Array<Pick<CategoryResidual, 'category' | 'peers' | 'weight' | 'runway_days' | 'pre_token'> & { residual_multiple: number }>;
  /** How many rows each farm verdict got. */
  verdicts: { farm: number; thin: number; skip: number };
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Where one pre-token row lands under the model. */
export interface Scored {
  p: SnapshotProtocol;
  multiple: number;
  lowMultiple: number;
  highMultiple: number;
  ev: ValueEvidence;
  maturity: number;
  growthPct: number;
  growthMult: number;
  odds: number;
  implied: number;
  lowValue: number;
  highValue: number;
  age: number | null;
  due: string | null;
}

/**
 * The model terms and the implied value one protocol gets. The band is the row's own multiple plus
 * or minus BAND_Z residual sigmas in log space, so a row that rests on a wider spread is shown a
 * wider range, and a category with more peers shows a narrower one. Both ends are still multiplied
 * by maturity, growth and odds, which are the row's own figures and do not move with the estimate's
 * spread.
 */
export function scoreOne(p: SnapshotProtocol, asOf: string, ev: ValueEvidence, odds: number): Scored {
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? MODEL.unknown_age_days;
  const runway = ev.runway_days;
  const maturity = Math.min(MODEL.maturity_ceiling, Math.max(MODEL.maturity_floor, runway > 0 ? ageForModel / runway : MODEL.maturity_ceiling));
  const growthPct = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, p.change_7d ?? 0));
  const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
  const factor = maturity * growthMult * odds;
  const implied = Math.max(1, Math.round(Math.max(1, p.tvl_usd) * ev.multiple * factor));
  const lowMultiple = Math.exp(ev.log_multiple - MODEL.band_z * ev.sigma);
  const highMultiple = Math.exp(ev.log_multiple + MODEL.band_z * ev.sigma);
  const lowValue = Math.max(1, Math.round(Math.max(1, p.tvl_usd) * lowMultiple * factor));
  const highValue = Math.max(lowValue, Math.round(Math.max(1, p.tvl_usd) * highMultiple * factor));
  return {
    p,
    multiple: ev.multiple,
    lowMultiple,
    highMultiple,
    ev,
    maturity,
    growthPct,
    growthMult,
    odds,
    implied,
    lowValue,
    highValue,
    age,
    due: dueDate(p.listed_at, runway),
  };
}

/** Whether a protocol is one the board may rank: pre-token and not a versioned pool of another. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !VERSIONED.test(p.name);
}

/** The index's own figures from the fitted curve and the live rows. */
function indexEvidence(protocols: SnapshotProtocol[], asOf: string, fit: ValueFit): IndexEvidence {
  const live = protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const medianTvl = median(live.map((p) => p.tvl_usd)) ?? 0;
  // The index multiple is the curve read at the median live protocol, so the band beside it is the
  // curve's own spread and the page's two figures come from one function.
  const level = Math.exp(curveLog(medianTvl, fit));
  const low = level * Math.exp(-MODEL.band_z * fit.sigma);
  const high = level * Math.exp(MODEL.band_z * fit.sigma);
  let inside = 0;
  for (const p of live) {
    const m = p.mcap_usd! / p.tvl_usd;
    if (m >= low && m <= high) inside++;
  }
  const ages = live.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  return {
    peers: live.length,
    multiple: level,
    low_multiple: low,
    high_multiple: high,
    runway_days: median(ages) ?? 365,
    median_tvl_usd: medianTvl,
    band_coverage: live.length ? inside / live.length : 0,
    band_rows: live.length,
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; fit: ValueFit; categories: Map<string, CategoryResidual>; index: IndexEvidence; evidence: HoldoutScore; oddsFit: ReturnType<typeof fitOdds> } {
  const { fit, categories } = fitValue(snapshot.protocols, snapshot.as_of);
  const index = indexEvidence(snapshot.protocols, snapshot.as_of, fit);
  const rates = launchRates(snapshot.protocols);
  const chains = chainCounts(snapshot.protocols);
  const rowsAll = snapshot.protocols.map((p) => ({ y: isPreToken(p) ? 0 : 1, x: features(p, snapshot.as_of, rates, chains) }));
  const oddsFit = fitOdds(rowsAll.map((r) => r.x), rowsAll.map((r) => r.y));
  const evidence = oddsHoldout(snapshot.protocols, snapshot.as_of);

  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but
  // the board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = snapshot.protocols.find((x) => x.slug === slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other pre-token protocol below the watchlist floor, by TVL.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) =>
    scoreOne(p, snapshot.as_of, valueEvidence(p, fit, categories, index.runway_days), oddsOf(oddsFit, features(p, snapshot.as_of, rates, chains))),
  );
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const board = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.age,
    due_date: s.due,
    implied_value_usd: s.implied,
    model: {
      peer_multiple: s.multiple,
      peer_peers: s.ev.peers,
      peer_source: s.ev.source,
      peer_weight: s.ev.weight,
      runway_days: s.ev.runway_days,
      maturity: s.maturity,
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      launch_odds: s.odds,
      sigma: s.ev.sigma,
      low_value_usd: s.lowValue,
      high_value_usd: s.highValue,
    },
    farm_steps: farmSteps(s.p, s.age, s.growthPct, s.implied, s.lowValue, s.highValue, s.multiple, s.ev.runway_days).map(stepText),
    farm: farmPayoff(s.p, s.age, s.implied, s.lowValue, s.highValue),
  }));
  return { board, fit, categories, index, evidence, oddsFit };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, fit, categories, index, evidence, oddsFit } = buildBoard(snapshot);
  const valueHoldout = walkForward(snapshot.protocols, snapshot.as_of);
  const live = liveRows(snapshot);
  const preToken = snapshot.protocols.filter(isPreToken);
  const ranked = board.filter((r) => snapshot.watchlist.includes(r.slug)).length;
  const visible = [...categories.values()]
    .sort((a, b) => b.peers - a.peers || a.category.localeCompare(b.category))
    .map((c) => ({
      category: c.category,
      peers: c.peers,
      weight: round4(c.weight),
      runway_days: Math.round(c.runway_days),
      pre_token: c.pre_token,
      residual_multiple: round4(Math.exp(c.residual)),
    }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: MODEL,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    ranked_size: ranked,
    live_size: snapshot.protocols.length - preToken.length,
    accounted: snapshot.protocols.length,
    never_ranked: preToken.length - board.length,
    index: {
      peers: index.peers,
      multiple: round4(index.multiple),
      low_multiple: round4(index.low_multiple),
      high_multiple: round4(index.high_multiple),
      runway_days: index.runway_days,
      median_tvl_usd: index.median_tvl_usd,
      band_coverage: round4(index.band_coverage),
      band_rows: index.band_rows,
    },
    evidence: { n: evidence.n, auc: round4(evidence.auc), brier: round4(evidence.brier), within_20: round4(evidence.within_20) },
    value_holdout: {
      n: valueHoldout.n,
      miss_median: round4(valueHoldout.miss_median),
      miss_p75: round4(valueHoldout.miss_p75),
      within_2x: round4(valueHoldout.within_2x),
      range_coverage: round4(valueHoldout.range_coverage),
      band_z: round4(valueHoldout.band_z),
      sigma_median: round4(valueHoldout.sigma_median),
    },
    value_curve: {
      slope: round4(fit.slope),
      level_multiple: round4(Math.exp(fit.intercept)),
      exponent: round4(fit.exponent),
      sigma: round4(fit.sigma),
      n: fit.n,
      floored: fit.floored,
    },
    odds_names: [...oddsFit.names],
    odds_weights: oddsFit.weights.map(round4),
    rows: board.map(radarRow),
    live,
    categories: visible,
    verdicts: {
      farm: board.filter((r) => r.farm.verdict === 'farm').length,
      thin: board.filter((r) => r.farm.verdict === 'thin').length,
      skip: board.filter((r) => r.farm.verdict === 'skip').length,
    },
  };
  return { board, radar };
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    due_date: row.due_date,
    implied_value_usd: row.implied_value_usd,
    peer_multiple: row.model.peer_multiple,
    peer_peers: row.model.peer_peers,
    peer_source: row.model.peer_source,
    peer_weight: row.model.peer_weight,
    maturity: row.model.maturity,
    runway_days: row.model.runway_days,
    growth_pct: row.model.growth_pct,
    growth_multiplier: row.model.growth_multiplier,
    launch_odds: row.model.launch_odds,
    sigma: row.model.sigma,
    low_value_usd: row.model.low_value_usd,
    high_value_usd: row.model.high_value_usd,
    farm_steps: row.farm_steps,
    capital_usd: row.farm.capital,
    gas_usd: row.farm.gas,
    weeks: row.farm.weeks,
    share: Math.round(row.farm.share * 1e8) / 1e8,
    claim_usd: Math.round(row.farm.claim_usd),
    cover: Math.round(row.farm.cover * 100) / 100,
    cover_low: Math.round(row.farm.cover_low * 100) / 100,
    cover_high: Math.round(row.farm.cover_high * 100) / 100,
    verdict: row.farm.verdict,
  };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `the board holds ${board.length} rows, and the gate needs 100`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!(r.model.low_value_usd <= r.implied_value_usd && r.model.high_value_usd >= r.implied_value_usd)) return `${r.slug} has a range that does not bracket its point estimate`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** The rows a JSON board file holds, for main.ts. */
export function boardJson(rows: BoardRow[]): string {
  return `${JSON.stringify({ rows })}\n`;
}

export { LIVE_ROWS, type LiveRow, type FarmStep, type CategoryResidual, type ValueEvidence, type ValueFit, median, curveLog };
