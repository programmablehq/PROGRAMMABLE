import type { RobinhoodLaunch, RobinhoodModuleLaunch, RobinhoodLaunchList, RobinhoodProfileLaunchList, RobinhoodProfilePageSize } from "@/lib/robinhood-launches";
import { isRobinhoodModuleLaunch, isRobinhoodModuleSourceKind } from "@/lib/robinhood-launches";
import { DEFAULT_EXPLORE_FILTERS, type RobinhoodExploreFilters } from "@/lib/robinhood-explore-filters";
import { isPinnedRobinhoodToken } from "@/lib/robinhood-explore-policy";
import { isRobinhoodProjectedLaunch } from "@/lib/custom-launch/launch-projection-v1";

export type Checkpoint = { number: string; hash: string };
// An operator observation is attached only after the reader matches the private
// checkpoint to the exact saved Blob. A JSON field cannot set this symbol.
export const indexObservation = Symbol("verified Robinhood index observation");
export type IndexObservation = { checkedAt: string; routerThrough: Checkpoint };
export type RobinhoodSnapshot = {
  [indexObservation]?: IndexObservation;
  version: 1;
  chainId: 4663;
  routerAddress: string;
  binding: string;
  startBlock: string;
  cursor: Checkpoint | null;
  checkpoints: Checkpoint[];
  finalizedBlock: string;
  updatedAt: string;
  items: RobinhoodLaunch[];
  pending?: { block: Checkpoint; items: RobinhoodLaunch[] } | null;
  moduleMode?: ModuleModeSnapshot | null;
  /** Additional exact releases. The original lane keeps its stored identity and checkpoint. */
  moduleModeSources?: ModuleModeSnapshot[];
  launchProjections?: LaunchProjectionSnapshot | null;
};

export type LaunchProjectionSnapshot = {
  version: 1;
  sourceUrl: string;
  updatedAt: string;
  nextCursor: string | null;
  /** Last fully verified traversal; page progress must not refresh this observation. */
  completedAt?: string | null;
  items: RobinhoodLaunch[];
};

export type ModuleModeSnapshot = {
  version: 1;
  sourceKind: RobinhoodModuleLaunch["sourceKind"];
  factoryVersion?: "v1" | "v2" | "v3";
  chainId: 4663;
  sourceAddress: string;
  releaseDigest: string;
  startBlock: string;
  cursor: Checkpoint | null;
  checkpoints: Checkpoint[];
  finalizedBlock: string;
  updatedAt: string;
  items: RobinhoodModuleLaunch[];
  pending?: { block: Checkpoint; items: RobinhoodModuleLaunch[] } | null;
};

const ADDRESS = /^0x[\da-f]{40}$/i;
const HASH = /^0x[\da-f]{64}$/i;
const BLOCK = /^(0|[1-9]\d{0,19})$/;
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === "string" && pattern.test(value);
const date = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const checkpoint = (value: unknown): value is Checkpoint =>
  isObject(value) && matches(value.number, BLOCK) && matches(value.hash, HASH);

export function parseSnapshot(value: unknown): RobinhoodSnapshot {
  if (!isObject(value) || value.version !== 1 || value.chainId !== 4663
    || !matches(value.routerAddress, ADDRESS) || !matches(value.binding, HASH)
    || !matches(value.startBlock, BLOCK) || !matches(value.finalizedBlock, BLOCK)
    || !date(value.updatedAt) || !(value.cursor === null || checkpoint(value.cursor))
    || !Array.isArray(value.checkpoints) || value.checkpoints.length > 16
    || !value.checkpoints.every(checkpoint) || !Array.isArray(value.items)
    || value.items.length > 10_000) throw new Error("Invalid Robinhood index");
  const ids = new Set<string>();
  const tokens = new Set<string>();
  for (const row of value.items) {
    if (!isObject(row) || row.sourceKind !== undefined
      || !["routerAddress", "tokenAddress", "hookAddress", "creator", "poolManager"].every((key) => matches(row[key], ADDRESS))
      || !["launchId", "poolId", "stampHash", "transactionHash", "blockHash"].every((key) => matches(row[key], HASH))
      || String(row.routerAddress).toLowerCase() !== value.routerAddress.toLowerCase()
      || !matches(row.blockNumber, BLOCK) || !Number.isSafeInteger(row.logIndex) || Number(row.logIndex) < 0
      || !(row.launchedAt === null || date(row.launchedAt))
      || !(["name", "symbol"] as const).every((key) => row[key] === null || (typeof row[key] === "string" && row[key].length <= 128))
      || !(row.decimals === null || (Number.isInteger(row.decimals) && Number(row.decimals) >= 0 && Number(row.decimals) <= 255))
      || value.cursor === null || BigInt(row.blockNumber) > BigInt(value.cursor.number)
      || BigInt(row.blockNumber) < BigInt(value.startBlock)) throw new Error("Invalid Robinhood launch");
    const id = String(row.launchId).toLowerCase();
    const token = String(row.tokenAddress).toLowerCase();
    if (ids.has(id) || tokens.has(token)) throw new Error("Duplicate Robinhood launch");
    ids.add(id);
    tokens.add(token);
  }
  const cursor = value.cursor;
  if (cursor && (BigInt(cursor.number) > BigInt(value.finalizedBlock)
    || value.checkpoints.some((point) => BigInt(point.number) > BigInt(cursor.number)))) {
    throw new Error("Invalid Robinhood checkpoint");
  }
  if (value.pending != null) {
    const pending = asPending(value.pending);
    if (BigInt(pending.block.number) > BigInt(value.finalizedBlock)
      || pending.items.some((row) => row.blockNumber !== pending.block.number || row.blockHash !== pending.block.hash)) {
      throw new Error("Invalid pending block");
    }
    parseSnapshot({ ...value, pending: null, cursor: pending.block, checkpoints: [], items: pending.items });
  }
  if (value.moduleModeSources !== undefined && (!Array.isArray(value.moduleModeSources) || value.moduleModeSources.length > 32)) {
    throw new Error("Invalid Module Mode sources");
  }
  const sources = [value.moduleMode, ...(value.moduleModeSources as unknown[] ?? [])].filter(source => source != null);
  const sourceAddresses = new Set<string>();
  const sourceReleases = new Set<string>();
  const poolIdentity = (row: RobinhoodLaunch) => row.poolManager && row.poolId ? `${row.poolManager.toLowerCase()}:${row.poolId.toLowerCase()}` : null;
  const pools = new Set((value.items as RobinhoodLaunch[]).flatMap(row => { const pool = poolIdentity(row); return pool ? [pool] : []; }));
  for (const source of sources) {
    const modules = parseModuleModeSnapshot(source);
    const address = modules.sourceAddress.toLowerCase();
    const digest = modules.releaseDigest.toLowerCase();
    if (sourceAddresses.has(address) || sourceReleases.has(digest)) throw new Error("Duplicate Module Mode source");
    sourceAddresses.add(address); sourceReleases.add(digest);
    for (const row of modules.items) {
      const pool = poolIdentity(row);
      if (tokens.has(row.tokenAddress.toLowerCase()) || (pool && pools.has(pool))) throw new Error("Duplicate cross-source Robinhood launch");
      tokens.add(row.tokenAddress.toLowerCase()); if (pool) pools.add(pool);
    }
  }
  if (value.launchProjections != null) {
    const lane = value.launchProjections;
    if (!isObject(lane) || lane.version !== 1
      || lane.sourceUrl !== "https://api.programmable.market/v4/chains/4663/finalized-launch-projections"
      || !date(lane.updatedAt) || !(lane.nextCursor === null || typeof lane.nextCursor === "string" && lane.nextCursor.length <= 4096)
      || !(lane.completedAt == null || date(lane.completedAt) && Date.parse(lane.completedAt) <= Date.parse(String(lane.updatedAt)))
      || !Array.isArray(lane.items) || lane.items.length > 10000 || !lane.items.every(isRobinhoodProjectedLaunch)) {
      throw new Error("Invalid launch projection index");
    }
    const identities = lane.items.map(row => `${row.sourceKind}:${row.launchId}`);
    if (new Set(identities).size !== identities.length) throw new Error("Duplicate launch projection identity");
  }
  return value as RobinhoodSnapshot;
}

export function parseModuleModeSnapshot(value: unknown): ModuleModeSnapshot {
  if (!isObject(value) || value.version !== 1 || !isRobinhoodModuleSourceKind(value.sourceKind) || value.chainId !== 4663
    || (value.sourceKind === "module-foundation-v1" ? !["v1", "v2", "v3"].includes(String(value.factoryVersion)) : value.factoryVersion !== undefined)
    || !matches(value.sourceAddress, ADDRESS) || /^0x0{40}$/i.test(value.sourceAddress)
    || !matches(value.releaseDigest, HASH) || /^0x0{64}$/i.test(value.releaseDigest)
    || !matches(value.startBlock, BLOCK) || !matches(value.finalizedBlock, BLOCK) || !date(value.updatedAt)
    || !(value.cursor === null || checkpoint(value.cursor)) || !Array.isArray(value.checkpoints)
    || value.checkpoints.length > 16 || !value.checkpoints.every(checkpoint)
    || !Array.isArray(value.items) || value.items.length > 10_000) throw new Error("Invalid Module Mode index");
  const identities = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>()];
  for (const row of value.items) {
    if (!isObject(row) || !isRobinhoodModuleLaunch(row) || row.sourceKind !== value.sourceKind
      || (row.sourceKind === "module-foundation-v1" && row.factoryVersion !== value.factoryVersion)
      || row.sourceAddress.toLowerCase() !== value.sourceAddress.toLowerCase()
      || row.sourceReleaseDigest.toLowerCase() !== value.releaseDigest.toLowerCase()
      || !matches(row.blockNumber, BLOCK) || value.cursor === null || BigInt(row.blockNumber) > BigInt(value.cursor.number)
      || BigInt(row.blockNumber) < BigInt(value.startBlock)) {
      throw new Error("Invalid Module Mode launch");
    }
    const keys = [String(row.launchId), String(row.tokenAddress), row.poolManager && row.poolId ? `${row.poolManager}:${row.poolId}` : null, `${row.transactionHash}:${row.logIndex}`];
    keys.forEach((key, index) => { if (key === null) return; const id = key.toLowerCase(); if (identities[index].has(id)) throw new Error("Duplicate Module Mode launch"); identities[index].add(id); });
  }
  const cursor = value.cursor as Checkpoint | null;
  if (cursor && (BigInt(cursor.number) > BigInt(value.finalizedBlock)
    || value.checkpoints.some(point => BigInt(point.number) > BigInt(cursor.number)))) throw new Error("Invalid Module Mode checkpoint");
  if (value.pending != null) {
    const pending = asPending(value.pending);
    if (BigInt(pending.block.number) > BigInt(value.finalizedBlock)
      || pending.items.some(row => row.blockNumber !== pending.block.number || row.blockHash !== pending.block.hash)) throw new Error("Invalid pending Module Mode block");
    parseModuleModeSnapshot({ ...value, pending: null, cursor: pending.block, checkpoints: [], items: pending.items });
  }
  return value as ModuleModeSnapshot;
}

export function snapshotLaunches(snapshot: RobinhoodSnapshot | null): readonly RobinhoodLaunch[] {
  return [...(snapshot?.items ?? []), ...moduleModeSnapshots(snapshot).flatMap(source => source.items), ...(snapshot?.launchProjections?.items ?? [])];
}
export function moduleModeSnapshots(snapshot: RobinhoodSnapshot | null): readonly ModuleModeSnapshot[] {
  return [...(snapshot?.moduleMode ? [snapshot.moduleMode] : []), ...(snapshot?.moduleModeSources ?? [])];
}
/** Older snapshots prove completion only when their persisted cursor is exhausted. */
export function projectionCompletedAt(source: LaunchProjectionSnapshot): string | null {
  return source.completedAt ?? (source.nextCursor === null ? source.updatedAt : null);
}
export function projectionReadState(source: LaunchProjectionSnapshot, now: number, checkedAt?: string) {
  const completedAt = projectionCompletedAt(source);
  const updatedAt = completedAt && checkedAt ? checkedAt : completedAt ?? source.updatedAt;
  return { updatedAt, status: now - Date.parse(updatedAt) > 300_000 ? "stale" as const
    : completedAt ? "ready" as const : "syncing" as const };
}
/** An archive is complete only through its own saved finalized checkpoint. */
export function isArchivedModuleCheckpoint(source: ModuleModeSnapshot) {
  return process.env.PROGRAMMABLE_EXPLORE_ARCHIVE_LEGACY_LAUNCHES === "true"
    && !source.pending && source.cursor?.number === source.finalizedBlock;
}
function liveBlockSources(snapshot: RobinhoodSnapshot) {
  return [snapshot, ...moduleModeSnapshots(snapshot).filter(source => !isArchivedModuleCheckpoint(source))];
}
function blockObservedAt(source: RobinhoodSnapshot | ModuleModeSnapshot) {
  return ("routerAddress" in source && source[indexObservation]?.checkedAt) || source.updatedAt;
}
function snapshotStatus(snapshot: RobinhoodSnapshot | null, now: number): RobinhoodLaunchList["status"] {
  if (!snapshot) return "unavailable";
  const sources = liveBlockSources(snapshot);
  if (sources.some(source => now - Date.parse(blockObservedAt(source)) > 300_000)) return "stale";
  const projection = snapshot.launchProjections && projectionReadState(snapshot.launchProjections, now, snapshot[indexObservation]?.checkedAt);
  if (projection?.status === "stale") return "stale";
  if (projection?.status === "syncing"
    || (!projection && process.env.PROGRAMMABLE_EXPLORE_ARCHIVE_LEGACY_LAUNCHES === "true")) return "syncing";
  return sources.some(source => source.pending || source.cursor?.number !== source.finalizedBlock) ? "syncing" : "ready";
}
function snapshotUpdatedAt(snapshot: RobinhoodSnapshot | null): string | null {
  if (!snapshot) return null;
  const times = liveBlockSources(snapshot).map(blockObservedAt);
  if (snapshot.launchProjections) times.push(snapshot[indexObservation]?.checkedAt
    ?? projectionCompletedAt(snapshot.launchProjections) ?? snapshot.launchProjections.updatedAt);
  return times.reduce((oldest, time) => Date.parse(time) < Date.parse(oldest) ? time : oldest);
}

/** A coin keeps the freshness and progress of the source that actually contains its verified record. */
export function tokenLaunchRecord(snapshot: RobinhoodSnapshot | null, address: string, now = Date.now()): {
  status: RobinhoodLaunchList["status"]; updatedAt: string | null; token: RobinhoodLaunch | null;
} {
  const identity = address.toLowerCase();
  const sources = snapshot ? [snapshot, ...moduleModeSnapshots(snapshot), ...(snapshot.launchProjections ? [snapshot.launchProjections] : [])] : [];
  for (const source of sources) {
    const token = source.items.find(row => row.tokenAddress.toLowerCase() === identity
      || row.launchProjection?.components.some(component => component.expectedAddress.toLowerCase() === identity));
    if (!token) continue;
    if ("nextCursor" in source) return { ...projectionReadState(source, now, snapshot?.[indexObservation]?.checkedAt), token };
    const syncing = Boolean(source.pending || source.cursor?.number !== source.finalizedBlock);
    const updatedAt = blockObservedAt(source);
    return {
      status: now - Date.parse(updatedAt) > 300_000 ? "stale" : syncing ? "syncing" : "ready",
      updatedAt,
      token,
    };
  }
  return { status: snapshotStatus(snapshot, now), updatedAt: snapshotUpdatedAt(snapshot), token: null };
}

function asPending(value: unknown) {
  if (!isObject(value) || !checkpoint(value.block) || !Array.isArray(value.items) || value.items.length === 0) {
    throw new Error("Invalid pending block");
  }
  return value as { block: Checkpoint; items: RobinhoodLaunch[] };
}

/** One card per canonical token; legacy and projection lanes can describe the same launch. */
export function exploreCatalog(snapshot: RobinhoodSnapshot | null): RobinhoodLaunch[] {
  const unique = new Map<string, RobinhoodLaunch>();
  for (const row of snapshotLaunches(snapshot)) {
    if (row.launchProjection?.publication?.visibility === "unlisted") continue;
    const key = row.tokenAddress.toLowerCase();
    // Preserve the original canonical record when an additive lane repeats its token.
    if (!unique.has(key)) unique.set(key, row);
  }
  return [...unique.values()];
}

export function robinhoodLaunchMatcher(query: string, filters: RobinhoodExploreFilters) {
  const q = query.trim().toLowerCase();
  return (row: RobinhoodLaunch) => (filters.mode === "module" ? isRobinhoodModuleSourceKind(row.sourceKind)
    : filters.mode === "custom" ? row.sourceKind === undefined || isRobinhoodProjectedLaunch(row) : true) && (!q
    || [row.name, row.symbol, row.tokenAddress, row.hookAddress].some(value => value?.toLowerCase().includes(q)));
}

export function launchList(snapshot: RobinhoodSnapshot | null, page = 1, query = "", now = Date.now(), filters: RobinhoodExploreFilters = DEFAULT_EXPLORE_FILTERS, marketCaps: ReadonlyMap<string, number> = new Map(), size: 6 | 8 | 10 | 50 = 50, volumes24h: ReadonlyMap<string, number> = new Map(), eligibleTokens?: ReadonlySet<string>): RobinhoodLaunchList {
  // Discovery eligibility is applied before the persistent pin, search and pagination.
  // The underlying catalog and direct/profile history remain complete.
  const visible = exploreCatalog(snapshot).filter(row => !eligibleTokens || eligibleTokens.has(row.tokenAddress.toLowerCase()));
  const pinned = visible.find((row) => isPinnedRobinhoodToken(row.tokenAddress, snapshot?.chainId ?? 0));
  const metric = (address: string) => {
    const value = (filters.sort === "activity" ? volumes24h : marketCaps).get(address.toLowerCase());
    return value != null && Number.isFinite(value) && value >= 0 ? value : null;
  };
  const matches = robinhoodLaunchMatcher(query, filters);
  const matchingItems = visible.filter(matches).length;
  const items = visible.filter((row) => row !== pinned && matches(row))
    .toSorted((a, b) => {
    if (filters.sort === "highest" || filters.sort === "lowest" || filters.sort === "activity") {
      const aCap = metric(a.tokenAddress);
      const bCap = metric(b.tokenAddress);
      if (aCap === null && bCap !== null) return 1;
      if (bCap === null && aCap !== null) return -1;
      if (aCap !== null && bCap !== null && aCap !== bCap) return filters.sort === "lowest" ? aCap - bCap : bCap - aCap;
    }
    const newest = BigInt(a.blockNumber) === BigInt(b.blockNumber)
      ? b.logIndex - a.logIndex : BigInt(a.blockNumber) > BigInt(b.blockNumber) ? -1 : 1;
    return (filters.sort === "oldest" ? -newest : newest) || a.tokenAddress.toLowerCase().localeCompare(b.tokenAddress.toLowerCase());
  });
  // The persistent pin occupies one slot, is counted once, and is never in the paginated slice.
  const pageSize = size - Number(Boolean(pinned));
  const totalItems = items.length + Number(Boolean(pinned));
  const totalPages = Math.max(pinned ? 1 : 0, Math.ceil(items.length / pageSize));
  const requestedPage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const number = Math.min(requestedPage, Math.max(1, totalPages));
  const status = snapshotStatus(snapshot, now);
  return {
    chainId: 4663, status, updatedAt: snapshotUpdatedAt(snapshot),
    items: [...(pinned ? [pinned] : []), ...items.slice((number - 1) * pageSize, number * pageSize)],
    page: { number, size, totalItems, totalPages, hasMore: number < totalPages, ...(matchingItems !== totalItems ? { matchingItems } : {}) },
  };
}

// A profile shows the recorded launch wallet's history. Explore's display policy
// and market ranking do not change which canonical launches belong to that wallet.
// Deployed clients require the legacy 50-row default; the website opts into five.
export function profileLaunchList(snapshot: RobinhoodSnapshot | null, account: string, page = 1, now = Date.now(), size: RobinhoodProfilePageSize = 50): RobinhoodProfileLaunchList {
  const normalizedAccount = account.toLowerCase();
  if (!ADDRESS.test(normalizedAccount)) throw new Error("Invalid Robinhood profile account");
  const items = snapshotLaunches(snapshot)
    .filter((row) => row.creator.toLowerCase() === normalizedAccount && row.launchProjection?.publication?.visibility !== "unlisted")
    .toSorted((a, b) => {
      const newest = BigInt(a.blockNumber) === BigInt(b.blockNumber)
        ? b.logIndex - a.logIndex : BigInt(a.blockNumber) > BigInt(b.blockNumber) ? -1 : 1;
      return newest || a.tokenAddress.toLowerCase().localeCompare(b.tokenAddress.toLowerCase());
    });
  const totalPages = Math.ceil(items.length / size);
  const requestedPage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const number = Math.min(requestedPage, Math.max(1, totalPages));
  const status = snapshotStatus(snapshot, now);
  return {
    chainId: 4663, account: normalizedAccount, status, updatedAt: snapshotUpdatedAt(snapshot),
    items: items.slice((number - 1) * size, number * size),
    page: { number, size, totalItems: items.length, totalPages, hasMore: number < totalPages },
  };
}
