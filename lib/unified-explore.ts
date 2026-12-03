import { isDiscoverableRobinhoodToken, isPinnedRobinhoodToken } from "./robinhood-explore-policy";
import type { RobinhoodExploreFilters } from "./robinhood-explore-filters";
import { isPublicExploreIdentityV1 } from "./explore-public-visibility";
import { coinValuation, type RobinhoodCoinMarket } from "./robinhood-presentation";
import type { ViewChainId } from "./view-chain";

export type UnifiedExploreIdentity = Readonly<{
  chainId: ViewChainId;
  tokenAddress: string;
  hookAddress: string | null;
  name: string | null;
  symbol: string | null;
  launchedAt: string | null;
  mode: "module" | "custom" | "classic";
}>;

export function exploreIdentityKey(identity: Readonly<{ chainId?: ViewChainId; tokenAddress: string }>) {
  return `${identity.chainId ?? 4663}:${identity.tokenAddress.toLowerCase()}`;
}

export const EXPLORE_MIN_MARKET_CAP_USD = 40_000;

// Finalized tests from the Programmable release-verification wallet. These
// identities affect the public listing only, including exact-address searches.
const INTERNAL_VERIFICATION_LAUNCHES = new Set([
  "4663:0x25d42c29cfac0cf5332547592270db7b6aed94b2", // Programmable RPC Check (PMRPC)
  "4663:0xfa2c317c0b546af83d0a236f65d62b66322bbad6", // Programmable History Fix (PMHIST1)
  "4663:0xc98e3f02078dabd755152b4fec526aebadd901c1", // Programmable Native Fees V2 (PMFEEV2)
  "4663:0xbb4b1bf4d5a732eeb3fbec1619344cca7b59502f", // Programmable Automatic Fees (PMFEE15)
  "4663:0x8c30993dbd0c74b7b1c985111cdf20a924960d90", // Programmable Review Check (PMREV12)
  "4663:0xcccc7b4c5a8f6167ab504fb43795ad04299e5d05", // Programmable Preparation Check (PMPREP11)
  "4663:0xafcc8b28e6a15078f4c3623ac714e6f61a122fe2", // Programmable Readiness Check (PMREADY11)
  "4663:0x94ca198c19bd208774d19afcfc51dcd90edc79b0", // Programmable Elysium Recovery Check (PMERFX10)
  "99901:0xf700c08385a817e716a40fb7932a7649347c83da", // Programmable Elysium Check (PMELY10)
  "4663:0x3e6b4dfb607d9ac26356c726174253757889b500", // Programmable Elysium Release Check (PMEREL10)
  "4663:0x474e30adaac7e359107fc08e43bc7aab2ea0696a", // Programmable Elysium API Check (PMEAPI10)
  "4663:0xe00d6ea64976da53ac93af56682f8efaeda0e954", // Programmable Review Renewal Check (PMRR9)
  "4663:0x753b73da7eb0262797c4f6bf0961cee78f330c74", // Programmable Runtime Check (PMAI6)
  "4663:0x3feee4e0075e01d555c63638ee8148661c1dd13b", // Programmable Runtime Check (PMAI5)
  "4663:0x95f47fb6345edf26bf0d887afc31f57524905afc", // API Completion Check (CHECK)
  "4663:0xca9ed02b0e26297fc85cb498937a0777f5ac0da6", // API Route Fee Check (CHECK)
  "4663:0xe56bb223925e011ff5f1127c0b1f143da04f9860", // API Execution Check (CHECK)
  "4663:0xfa93f84c314aecd360ad8ddda623f0def086a3b5", // API Recovery Check (CHECK)
]);

export function isListedExploreIdentity(row: Pick<UnifiedExploreIdentity, "chainId" | "tokenAddress">) {
  return isPublicExploreIdentityV1(row, row.chainId)
    && (row.chainId !== 4663 || isDiscoverableRobinhoodToken(row.tokenAddress))
    && !INTERNAL_VERIFICATION_LAUNCHES.has(exploreIdentityKey(row));
}

export function meetsExploreMarketCapMinimum(market: RobinhoodCoinMarket | undefined) {
  // A fully diluted valuation below the floor also bounds the circulating cap.
  const valuation = coinValuation(market).value;
  return valuation === null || valuation >= EXPLORE_MIN_MARKET_CAP_USD;
}

export type ExploreSearchFields = Pick<UnifiedExploreIdentity, "name" | "symbol" | "tokenAddress" | "hookAddress">;

export function exploreQueryMatcher(query: string) {
  const term = query.normalize("NFC").trim().replace(/^\$/, "").toLowerCase();
  return (row: ExploreSearchFields) => !term || [row.name, row.symbol, row.tokenAddress, row.hookAddress]
    .some(value => value?.normalize("NFC").toLowerCase().includes(term));
}

/** Rank the complete verified catalog before slicing a page. Block heights are not comparable across chains. */
export function selectUnifiedExplorePage<T extends UnifiedExploreIdentity>(
  catalog: readonly T[], page: number, query: string, filters: RobinhoodExploreFilters,
  values: ReadonlyMap<string, number>, size: 6 | 8 | 10 | 50,
) {
  const identities = new Set<string>();
  for (const row of catalog) {
    const key = exploreIdentityKey(row);
    if (identities.has(key)) throw new Error("Conflicting launch identities");
    identities.add(key);
  }
  const matchesQuery = exploreQueryMatcher(query);
  const matches = (row: T) => ((filters.mode ?? "all") === "all" || row.mode === filters.mode)
    && matchesQuery(row);
  const matchingItems = catalog.filter(matches).length;
  const pinned = filters.matchesOnly ? undefined : catalog.find(row => isPinnedRobinhoodToken(row.tokenAddress, row.chainId));
  const metric = (row: T) => {
    const value = values.get(exploreIdentityKey(row));
    return value !== undefined && Number.isFinite(value) && value >= 0 ? value : null;
  };
  const timestamp = (row: T) => row.launchedAt ? Date.parse(row.launchedAt) || 0 : 0;
  const rows = catalog.filter(row => row !== pinned && matches(row)).toSorted((a, b) => {
    if (["highest", "lowest", "activity"].includes(filters.sort)) {
      const left = metric(a), right = metric(b);
      if (left === null && right !== null) return 1;
      if (right === null && left !== null) return -1;
      if (left !== null && right !== null && left !== right) return filters.sort === "lowest" ? left - right : right - left;
    }
    const newest = timestamp(b) - timestamp(a);
    return (filters.sort === "oldest" ? -newest : newest) || exploreIdentityKey(a).localeCompare(exploreIdentityKey(b));
  });
  const capacity = size - Number(Boolean(pinned));
  const totalItems = rows.length + Number(Boolean(pinned));
  const totalPages = Math.max(pinned ? 1 : 0, Math.ceil(rows.length / capacity));
  const number = Math.min(Math.max(1, page), Math.max(1, totalPages));
  return {
    items: [...(pinned ? [pinned] : []), ...rows.slice((number - 1) * capacity, number * capacity)],
    page: { number, size, totalItems, matchingItems, totalPages, hasMore: number < totalPages },
  };
}
