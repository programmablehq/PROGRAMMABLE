import "server-only";
import { DatabaseSync } from "node:sqlite";
import { marketPool } from "@/lib/market/codex";
import type { RobinhoodCoinMarket } from "@/lib/robinhood-presentation";
import { EXPLORE_MIN_MARKET_CAP_USD, exploreIdentityKey } from "@/lib/unified-explore";
import type { ViewChainId } from "@/lib/view-chain";

type PoolIdentity = { chainId: ViewChainId; tokenAddress: string; poolId?: string | null };
type Decision = { pool_key: string; observed_ms: number; below_floor: number };

let store: DatabaseSync | undefined;
function visibilityStore() {
  if (store) return store;
  const db = new DatabaseSync(process.env.PROGRAMMABLE_EXPLORE_VISIBILITY_DB || ":memory:");
  db.exec(`PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS explore_market_visibility (
      pool_key TEXT PRIMARY KEY, observed_ms INTEGER NOT NULL, below_floor INTEGER NOT NULL CHECK (below_floor IN (0, 1))
    ) STRICT`);
  store = db;
  return db;
}

function belowFloor(market: RobinhoodCoinMarket) {
  const cap = market.marketCapUsd;
  if (cap !== null && Number.isFinite(cap) && cap >= 0) return cap < EXPLORE_MIN_MARKET_CAP_USD;
  // FDV below the floor is an upper bound. FDV above it cannot establish a circulating cap.
  const fdv = market.fdvUsd;
  return fdv != null && Number.isFinite(fdv) && fdv >= 0 && fdv < EXPLORE_MIN_MARKET_CAP_USD ? true : null;
}

/** Retain verified listing decisions across missing quotes without publishing an old price. */
export function readBelowExploreFloor(catalog: readonly PoolIdentity[], markets: ReadonlyMap<string, RobinhoodCoinMarket>) {
  const db = visibilityStore();
  const hidden = new Set<string>();
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    const decisions = new Map((db.prepare("SELECT pool_key, observed_ms, below_floor FROM explore_market_visibility").all() as Decision[])
      .map(row => [row.pool_key, row]));
    const save = db.prepare(`INSERT INTO explore_market_visibility(pool_key, observed_ms, below_floor) VALUES (?, ?, ?)
      ON CONFLICT(pool_key) DO UPDATE SET observed_ms=excluded.observed_ms, below_floor=excluded.below_floor`);

    for (const row of catalog) {
      if (!row.poolId || !marketPool.test(row.poolId)) continue;
      const identity = exploreIdentityKey(row);
      const poolId = row.poolId.toLowerCase();
      const key = identity + ":" + poolId;
      const saved = decisions.get(key);
      let below = saved?.below_floor === 1;
      const market = markets.get(identity);
      if (market?.poolId.toLowerCase() === poolId) {
        const observed = Date.parse(market.observedAt);
        const decision = belowFloor(market);
        if (decision !== null && observed > (saved?.observed_ms ?? 0) && observed <= now) {
          below = decision;
          const update = { pool_key: key, observed_ms: observed, below_floor: Number(below) };
          save.run(key, observed, update.below_floor);
          decisions.set(key, update);
        }
      }
      if (below) hidden.add(identity);
    }
    db.exec("COMMIT");
    return hidden;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
