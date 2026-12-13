// The snapshot's shapes, kept in one place so the model, the fit and the page's data agree.
//
// The sealed input carries exactly ten fields per protocol and two more on the document. Anything
// the model reads is here; anything else the snapshot holds is ignored, so a snapshot with extra
// keys still scores the same way.

/** The snapshot's protocol entry: the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}