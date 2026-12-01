import "server-only";
import { unstable_cache } from "next/cache";
import { DEFAULT_EXPLORE_FILTERS, type RobinhoodExploreFilters } from "@/lib/robinhood-explore-filters";
import { isDiscoverableRobinhoodToken, isPinnedRobinhoodToken } from "@/lib/robinhood-explore-policy";
import { readRobinhoodMarkets, readRobinhoodPresentations } from "@/lib/server/robinhood-presentation";
import type { RobinhoodCoinMarket, RobinhoodCoinPresentation } from "@/lib/robinhood-presentation";
import type { RobinhoodProfilePageSize } from "@/lib/robinhood-launches";
import { exploreCatalog, launchList, moduleModeSnapshots, profileLaunchList, robinhoodLaunchMatcher, snapshotLaunches, tokenLaunchRecord, projectionCompletedAt } from "./model";
import { indexStore } from "./store";

// A page reads the saved list only. Failures never fall through to an RPC.
const readSnapshot = unstable_cache(async () => (await indexStore().read())?.snapshot ?? null,
  ["robinhood-website-index-v1"], { revalidate: 60 });

/** Complete verified discovery identities. Presentation and paging never determine membership. */
export async function readRobinhoodExploreCatalog() {
  try {
    const snapshot = await readSnapshot();
    const state = launchList(snapshot);
    return { status: state.status, updatedAt: state.updatedAt,
      items: exploreCatalog(snapshot).filter(row => isDiscoverableRobinhoodToken(row.tokenAddress)),
      sourceEvidence: snapshot ? {
        router: { source: "canonical-launch-stamp-router", sourceAddress: snapshot.routerAddress, binding: snapshot.binding,
          startBlock: snapshot.startBlock, cursor: snapshot.cursor, finalizedBlock: snapshot.finalizedBlock, updatedAt: snapshot.updatedAt },
        modules: moduleModeSnapshots(snapshot).map(source => ({ source: source.sourceKind, sourceAddress: source.sourceAddress,
          ...(source.factoryVersion ? { factoryVersion: source.factoryVersion } : {}),
          releaseDigest: source.releaseDigest, startBlock: source.startBlock, cursor: source.cursor,
          finalizedBlock: source.finalizedBlock, updatedAt: source.updatedAt })),
        launchProjections: snapshot.launchProjections ? { sourceUrl: snapshot.launchProjections.sourceUrl,
          updatedAt: snapshot.launchProjections.updatedAt, completedAt: projectionCompletedAt(snapshot.launchProjections), nextCursor: snapshot.launchProjections.nextCursor } : null,
      } : null };
  } catch {
    return { status: "unavailable" as const, updatedAt: null, items: [], sourceEvidence: null };
  }
}

export async function readRobinhoodLaunches(page = 1, query = "", filters: RobinhoodExploreFilters = DEFAULT_EXPLORE_FILTERS, pageSize: 6 | 8 | 10 | 50 = 50) {
  try {
    const snapshot = await readSnapshot();
    const visible = exploreCatalog(snapshot).filter(row => isDiscoverableRobinhoodToken(row.tokenAddress));
    const marketRanked = ["highest", "lowest", "activity"].includes(filters.sort);
    const matches = robinhoodLaunchMatcher(query, filters);
    const requested = marketRanked ? visible.filter(row => matches(row) || isPinnedRobinhoodToken(row.tokenAddress, 4663)) : [];
    const markets = requested.length ? await readRobinhoodMarkets(requested, visible).catch(() => new Map<string, RobinhoodCoinMarket>())
      : new Map<string, RobinhoodCoinMarket>();
    const caps = new Map(Array.from(markets).flatMap(([address, market]) => {
      const value = market.marketCapUsd;
      // A pool's calculated FDV is not a reported market capitalization.
      return value === null || !Number.isFinite(value) || value <= 0 ? [] : [[address.toLowerCase(), value] as const];
    }));
    const volumes = new Map(Array.from(markets).flatMap(([address, market]) => {
      const value = market.volume24hUsd;
      return value === null || !Number.isFinite(value) || value < 0 ? [] : [[address, value] as const];
    }));
    const eligibleTokens = new Set(visible.map(token => token.tokenAddress.toLowerCase()).filter(isDiscoverableRobinhoodToken));
    const list = launchList(snapshot, page, query, Date.now(), filters, caps, pageSize, volumes, eligibleTokens);
    if (!marketRanked && list.items.length) {
      const selected = await readRobinhoodMarkets(list.items, visible).catch(() => new Map<string, RobinhoodCoinMarket>());
      for (const [address, market] of selected) markets.set(address, market);
    }
    // Cards reuse the same market observations used to rank the matches.
    return { ...list, sourceEvidence: snapshot ? {
      router: { source: "canonical-launch-stamp-router", sourceAddress: snapshot.routerAddress, binding: snapshot.binding,
        startBlock: snapshot.startBlock, cursor: snapshot.cursor, finalizedBlock: snapshot.finalizedBlock, updatedAt: snapshot.updatedAt },
      modules: moduleModeSnapshots(snapshot).map(source => ({ source: source.sourceKind, sourceAddress: source.sourceAddress,
        ...(source.factoryVersion ? { factoryVersion: source.factoryVersion } : {}),
        releaseDigest: source.releaseDigest, startBlock: source.startBlock, cursor: source.cursor,
        finalizedBlock: source.finalizedBlock, updatedAt: source.updatedAt })),
      launchProjections: snapshot.launchProjections ? { sourceUrl: snapshot.launchProjections.sourceUrl,
        updatedAt: snapshot.launchProjections.updatedAt, completedAt: projectionCompletedAt(snapshot.launchProjections), nextCursor: snapshot.launchProjections.nextCursor } : null,
    } : null, presentations: await readRobinhoodPresentations(list.items, markets).catch(() => list.items.map(row => ({
      tokenAddress: row.tokenAddress, imageUrl: null, description: null, links: [], market: markets.get(row.tokenAddress.toLowerCase()) ?? null,
    }))) };
  } catch { return { ...launchList(null, page, query, Date.now(), filters, undefined, pageSize), sourceEvidence: null, presentations: [] as RobinhoodCoinPresentation[] }; }
}

export async function readRobinhoodToken(address: string) {
  try {
    return tokenLaunchRecord(await readSnapshot(), address);
  } catch { return { status: "unavailable" as const, updatedAt: null, token: null }; }
}

/** Committed Foundation rows have passed both providers and the source's finalized cursor. */
export async function hasFinalizedRobinhoodFoundationReceipt(address: string, transactionHash: string) {
  const token = address.toLowerCase(), hash = transactionHash.toLowerCase();
  const sources = moduleModeSnapshots(await readSnapshot());
  return sources.some(source => source.chainId === 4663 && source.sourceKind === "module-foundation-v1"
    && source.items.some(row => row.tokenAddress.toLowerCase() === token && row.transactionHash.toLowerCase() === hash));
}

/** A direct coin visit fetches only that coin's Codex market. */
export async function readRobinhoodTokenPresentation(address: string) {
  try {
    const snapshot = await readSnapshot();
    const record = tokenLaunchRecord(snapshot, address);
    if (!record.token) return { ...record, presentation: null };
    const presentations = await readRobinhoodPresentations([record.token]).catch(() => [] as RobinhoodCoinPresentation[]);
    return { ...record, presentation: presentations[0] ?? null };
  } catch {
    return { status: "unavailable" as const, updatedAt: null, token: null, presentation: null };
  }
}

export async function readRobinhoodProfileLaunches(account: string, page = 1, pageSize: RobinhoodProfilePageSize = 50) {
  const unavailable = profileLaunchList(null, account, page, Date.now(), pageSize);
  try { return profileLaunchList(await readSnapshot(), unavailable.account, page, Date.now(), pageSize); }
  catch { return unavailable; }
}

export async function readRobinhoodProfileClaimDescriptors(account: string) {
  if (!/^0x[0-9a-f]{40}$/i.test(account)) throw new Error("Invalid claim account");
  const rows = snapshotLaunches(await readSnapshot());
  const claims = rows.flatMap(row => row.launchProjection?.claimDescriptors.flatMap(descriptor =>
    [descriptor.requiredController, descriptor.beneficiary].some(value => value.toLowerCase() === account.toLowerCase())
      ? [{ launchId: row.launchId, name: row.name, descriptor }] : []) ?? []);
  // A descriptor may be referenced by multiple finalized launch records; one claim liability is shown once.
  return [...new Map(claims.map(claim => [`${claim.descriptor.chainId}:${claim.descriptor.accrualContract.toLowerCase()}:${claim.descriptor.claimId}`, claim])).values()];
}
