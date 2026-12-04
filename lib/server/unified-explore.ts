import { enrichElysiumMarkets } from "./elysium-market";
import { readElysiumExploreCatalog } from "./elysium-explore";
import { enrichHyperEvmMarkets } from "./hyperevm-market";
import { readHyperEvmExploreCatalog } from "./hyperevm-explore";
import { ethereumModuleSourceForStamp, isEthereumModuleLaunchCandidate } from "@/lib/module-foundation/ethereum-release";
import { ethereumPairPresentation, launchPresentationDetails } from "@/lib/launch-presentation-details";
import "server-only";
import { readBaseExploreCatalog } from "./base-explore";

import { readRobinhoodExploreCatalog } from "./robinhood-index/read";
import { readEthereumUnifiedExploreCatalog } from "./ethereum-explore";
import { readRobinhoodMarkets, readRobinhoodPresentations } from "./robinhood-presentation";
import { readBelowExploreFloor } from "./explore-market-visibility";
import { readCodexMarkets } from "./codex-market";
import { readCodexTokenMetadata } from "./codex-token-metadata";
import { mergeCoinMetadata } from "@/lib/coin-metadata";
import { marketPool } from "@/lib/market/codex";
import { isRobinhoodModuleSourceKind } from "@/lib/robinhood-launches";
import { coinValuation, type RobinhoodCoinMarket } from "@/lib/robinhood-presentation";
import { exploreIdentityKey, exploreQueryMatcher, isListedExploreIdentity, selectUnifiedExplorePage, type ExploreSearchFields } from "@/lib/unified-explore";
import { isPinnedRobinhoodToken } from "@/lib/robinhood-explore-policy";
import type { ViewChainId } from "@/lib/view-chain";
import { exploreChainFilter, type RobinhoodExploreFilters } from "@/lib/robinhood-explore-filters";
import { readConfirmingEthereumLaunches } from "./confirming-launches";
import { PUBLIC_EXPLORE_CATALOG_EXCLUSIONS_V1 } from "@/lib/public-explore-catalog-v1";
import { isVisibleExploreQueryIdentityV1 } from "@/lib/explore-public-visibility";
import { liveLaunchObservations } from "@/lib/confirming-launches";
import { readRecentFoundationLaunches } from "./module-foundation/recent-launch-store";
import { readApprovedLaunchPresentations } from "./approved-launch-presentation";
import { readCustomAICatalog } from "@/lib/custom-ai/index.server";

const readers = {
  base: readBaseExploreCatalog,
  hyperevm: readHyperEvmExploreCatalog,
  elysium: readElysiumExploreCatalog,
  robinhood: readRobinhoodExploreCatalog,
  ethereum: readEthereumUnifiedExploreCatalog,
  robinhoodMarkets: readRobinhoodMarkets,
  ethereumMarkets: async (tokens: Parameters<typeof readCodexMarkets>[0], chainId = 1, universe = tokens) => {
    const markets=await readCodexMarkets(tokens,chainId,{ universe }).catch(error=>{if(chainId!==999&&chainId!==99901)throw error;return new Map<string,RobinhoodCoinMarket>();});
    return chainId===99901?enrichElysiumMarkets(tokens,markets):chainId===999?enrichHyperEvmMarkets(tokens,markets):markets;
  },
  robinhoodPresentations: readRobinhoodPresentations,
};

/** Verified launch identities with shared Codex market batches and one global ranking. */
export async function readUnifiedLaunches(page = 1, query = "", filters: RobinhoodExploreFilters & { publicDiscovery?: true } = { sort: "highest", mode: "all" },
  size: 6 | 8 | 10 | 50 = 10, dependencies: Omit<typeof readers, "base" | "hyperevm" | "elysium"> & Partial<Pick<typeof readers, "base" | "hyperevm" | "elysium">> = readers, account?: string) {
  const owner = account?.toLowerCase();
  if (owner && !/^0x[0-9a-f]{40}$/.test(owner)) throw new Error("Invalid profile account");
  const catalogSymbols = new Map<string, string | null>();
  const owned = (creator: string | undefined) => !owner || creator?.toLowerCase() === owner;
  const requestedChain = exploreChainFilter(filters);
  const wants = (chainId: 1 | 4663 | 8453 | 999 | 99901) => requestedChain === "all" || requestedChain === chainId;
  const needsCatalogMarkets = filters.publicDiscovery || ["highest", "lowest", "activity"].includes(filters.sort);
  const matchesQuery = exploreQueryMatcher(query);
  async function readCatalogMarkets<T extends ExploreSearchFields>(rows: readonly T[], chainId: ViewChainId,
    read: (requested: T[]) => Promise<Map<string, RobinhoodCoinMarket>>) {
    const requested = needsCatalogMarkets ? rows.filter(row =>
      (!filters.publicDiscovery || isListedExploreIdentity({ chainId, tokenAddress: row.tokenAddress }))
      && (matchesQuery(row) || (!filters.matchesOnly && isPinnedRobinhoodToken(row.tokenAddress, chainId)))) : [];
    return requested.length ? read(requested).catch(() => new Map<string, RobinhoodCoinMarket>()) : new Map<string, RobinhoodCoinMarket>();
  }
  type MarketIdentity = Parameters<typeof readCodexMarkets>[0][number];
  const universes = new Map<1 | 4663 | 8453 | 999 | 99901, MarketIdentity[]>();
  const indexedCatalog = new Set<string>();
  const retainUniverse = (chainId: 1 | 4663 | 8453 | 999 | 99901, rows: readonly { tokenAddress: string; poolId?: string | null }[]) => {
    for (const row of rows) indexedCatalog.add(exploreIdentityKey({ chainId, tokenAddress: row.tokenAddress }));
    universes.set(chainId, rows.filter(row => isVisibleExploreQueryIdentityV1(row, chainId, ""))
      .flatMap(row => typeof row.poolId === "string" && marketPool.test(row.poolId)
        ? [{ tokenAddress: row.tokenAddress, poolId: row.poolId }] : []));
  };
  const universeFor = (chainId: 1 | 4663 | 8453 | 999 | 99901, extra: readonly { tokenAddress: string; poolId?: string | null }[] = []) => [...new Map([
    ...(universes.get(chainId) ?? []), ...extra.flatMap(row => typeof row.poolId === "string" && marketPool.test(row.poolId)
      ? [{ tokenAddress: row.tokenAddress, poolId: row.poolId }] : []),
  ].map(row => [`${row.tokenAddress.toLowerCase()}:${row.poolId.toLowerCase()}`, row])).values()];
  const observations = wants(1) ? readConfirmingEthereumLaunches().catch(() => []) : Promise.resolve([]);
  const aiRead = wants(1) || wants(4663)
    ? readCustomAICatalog({
      chain: requestedChain === 1 || requestedChain === 4663 ? requestedChain : undefined,
      archive: process.env.PROGRAMMABLE_EXPLORE_ARCHIVE_LEGACY_LAUNCHES === "true",
    }).catch(() => ({ status:"unavailable" as const, updatedAt:null, items:[] }))
    : Promise.resolve({ status: "inactive" as const, updatedAt: null, items: [] });
  // Preserve each network's full visible universe before query/profile filters.
  // Every page and search then uses the same stable provider cache batches.
  const catalogs = [
    (wants(4663) ? dependencies.robinhood() : Promise.resolve({ status: "unavailable" as const, updatedAt: null, items: [], sourceEvidence: null })).catch(() => ({ status: "unavailable" as const, updatedAt: null, items: [], sourceEvidence: null })).then(catalog => {
      retainUniverse(4663, catalog.items);
      for (const row of catalog.items) catalogSymbols.set(exploreIdentityKey({ chainId: 4663, tokenAddress: row.tokenAddress }), row.symbol);
      return { ...catalog, items: catalog.items.filter(row => owned(row.creator) && isVisibleExploreQueryIdentityV1(row, 4663, query)) };
    }),
    (wants(1) ? dependencies.ethereum() : Promise.resolve({ status: "unavailable" as const, updatedAt: null, entries: [], sourceEvidence: null })).catch(() => ({ status: "unavailable" as const, updatedAt: null, entries: [], sourceEvidence: null })).then(catalog => {
      retainUniverse(1, catalog.entries);
      for (const entry of catalog.entries) catalogSymbols.set(exploreIdentityKey({ chainId: 1, tokenAddress: entry.tokenAddress }), entry.symbol);
      return { ...catalog, entries: catalog.entries.filter(entry => owned(entry.creatorAddress) && isVisibleExploreQueryIdentityV1(entry, 1, query)) };
    }),
    (wants(8453) && dependencies.base ? dependencies.base() : Promise.resolve({ status: "unavailable" as const, updatedAt: null, items: [], presentations: [], sourceEvidence: null }))
      .catch(() => ({ status: "unavailable" as const, updatedAt: null, items: [], presentations: [], sourceEvidence: null }))
      .then(catalog => { retainUniverse(8453, catalog.items); return { ...catalog, items: catalog.items.filter(row => owned(row.creator) && isVisibleExploreQueryIdentityV1(row, 8453, query)) }; }),
    (wants(999) && dependencies.hyperevm ? dependencies.hyperevm() : Promise.resolve({ status: "unavailable" as const, updatedAt: null, items: [], presentations: [], sourceEvidence: null }))
      .catch(() => ({ status: "unavailable" as const, updatedAt: null, items: [], presentations: [], sourceEvidence: null }))
      .then(catalog => { retainUniverse(999, catalog.items); return { ...catalog, items: catalog.items.filter(row => owned(row.creator) && isVisibleExploreQueryIdentityV1(row, 999, query)) }; }),
    (wants(99901) && dependencies.elysium ? dependencies.elysium() : Promise.resolve({ status: "unavailable" as const, updatedAt: null, items: [], presentations: [], sourceEvidence: null }))
      .catch(() => ({ status: "unavailable" as const, updatedAt: null, items: [], presentations: [], sourceEvidence: null }))
      .then(catalog => { retainUniverse(99901, catalog.items); return { ...catalog, items: catalog.items.filter(row => owned(row.creator) && isVisibleExploreQueryIdentityV1(row, 99901, query)) }; }),
  ] as const;
  // Recent receipt checks need catalog identities, not price responses. Start
  // them while independent market requests run, preserving indexed supersession.
  const recentRead = wants(1) || wants(4663) ? Promise.all([...catalogs, aiRead]).then(([, , , , , ai]) => {
    const indexed = new Set(indexedCatalog);
    for (const row of ai.items) indexed.add(exploreIdentityKey(row));
    return readRecentFoundationLaunches(indexed).catch(() => []);
  }) : Promise.resolve([]);
  const [[rh, rhMarkets], [eth, ethMarkets], [base, baseMarkets], [hyperevm, hyperMarkets], [elysium, elysiumMarkets]] = await Promise.all([
    catalogs[0].then(async catalog => [catalog, await readCatalogMarkets(catalog.items, 4663,
      rows => dependencies.robinhoodMarkets(rows, universes.get(4663)))] as const),
    catalogs[1].then(async catalog => [catalog, await readCatalogMarkets(catalog.entries, 1,
      rows => dependencies.ethereumMarkets(rows, 1, universes.get(1)))] as const),
    catalogs[2].then(async catalog => [catalog, await readCatalogMarkets(catalog.items, 8453,
      rows => dependencies.ethereumMarkets(rows, 8453, universes.get(8453)))] as const),
    catalogs[3].then(async catalog => [catalog, await readCatalogMarkets(catalog.items, 999,
      rows => dependencies.ethereumMarkets(rows, 999, universes.get(999)))] as const),
    catalogs[4].then(async catalog => [catalog, await readCatalogMarkets(catalog.items, 99901,
      rows => dependencies.ethereumMarkets(rows, 99901, universes.get(99901)))] as const),
  ]);
  const ai = await aiRead;
  const aiRows = ai.items.filter(row => wants(row.chainId) && owned(row.creator) && isVisibleExploreQueryIdentityV1(row,row.chainId,query));
  const aiMetadata = new Map(aiRows.map(row=>[exploreIdentityKey(row),row]));
  const sources = { robinhood: rh.status, ethereum: eth.status, base: base.status, hyperevm: hyperevm.status, elysium: elysium.status, customAI: ai.status };
  const activeSources = [wants(4663) ? rh : null, wants(1) ? eth : null,
    wants(8453) && dependencies.base ? base : null,
    wants(999) && dependencies.hyperevm ? hyperevm : null,
    wants(99901) && dependencies.elysium ? elysium : null,
    (wants(1) || wants(4663)) && ai.status !== "inactive" && ai.status !== "archived" ? ai : null].filter((source): source is NonNullable<typeof source> => source !== null);
  const available = activeSources.filter(source => source.status !== "unavailable");
  const status = !available.length ? "unavailable" as const : available.length < activeSources.length || available.some(source => source.status === "partial") ? "partial" as const
    : available.some(source => source.status === "stale") ? "stale" as const
      : available.some(source => source.status === "syncing") ? "syncing" as const : "ready" as const;
  const updatedAt = available.flatMap(source => source.updatedAt ? [source.updatedAt] : [])
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  const rhRows = rh.items.filter(row => isVisibleExploreQueryIdentityV1(row, 4663, query)).map(row => ({ ...row, chainId: 4663 as const,
    mode: isRobinhoodModuleSourceKind(row.sourceKind) ? "module" as const : "custom" as const }));
  const ethRows = eth.entries.filter(entry => isVisibleExploreQueryIdentityV1(entry, 1, query)).map(entry => {
    const stamp = entry.launchStampProvenance;
    const source = owner ? ethereumModuleSourceForStamp(entry) : null;
    return {
    chainId: 1 as const, mode: entry.launchCategoryProvenance.category === "classic" ? "classic" as const
      : isEthereumModuleLaunchCandidate(entry) ? "module" as const : "custom" as const,
    category: entry.launchCategoryProvenance.category,
    launchId: entry.launchStampProvenance?.launchId ?? entry.id, tokenAddress: entry.tokenAddress,
    hookAddress: entry.hookAddress, creator: entry.creatorAddress, transactionHash: entry.launchTransactionHash,
    blockNumber: entry.launchBlockNumber, launchedAt: entry.launchedAt, name: entry.name, symbol: entry.symbol,
    decimals: entry.tokenDecimals ?? null, provenance: entry.launchCategoryProvenance,
    poolId: entry.poolId,
    ...(source && stamp ? { foundationClaim: {
      tokenAddress: entry.tokenAddress, creator: stamp.launchWallet, hookAddress: stamp.poolKey.hooks,
      poolId: stamp.poolId, sourceReleaseDigest: source.releaseDigest,
      quoteAsset: stamp.poolKey.currency0.toLowerCase() === entry.tokenAddress.toLowerCase() ? stamp.poolKey.currency1 : stamp.poolKey.currency0,
    } } : {}),
    ...ethereumPairPresentation(entry),
  }; });
  const baseRows = base.items.filter(row => isVisibleExploreQueryIdentityV1(row, 8453, query));
  const hyperRows = hyperevm.items.filter(row => isVisibleExploreQueryIdentityV1(row, 999, query));
  const elysiumRows = elysium.items.filter(row => isVisibleExploreQueryIdentityV1(row, 99901, query));
  for (const row of [...baseRows, ...hyperRows, ...elysiumRows, ...elysiumRows]) catalogSymbols.set(exploreIdentityKey(row), row.symbol);
  const markets = new Map<string, RobinhoodCoinMarket>([
    ...[...rhMarkets].map(([address, market]) => [`4663:${address}`, market] as const),
    ...[...baseMarkets].map(([address, market]) => [`8453:${address}`, market] as const),
    ...[...elysiumMarkets].map(([address, market]) => [`99901:${address}`, market] as const),
    ...[...hyperMarkets].map(([address, market]) => [`999:${address}`, market] as const),
    ...[...ethMarkets].map(([address, market]) => [`1:${address}`, market] as const),
  ]);
  const indexed = new Set([...rhRows, ...ethRows, ...baseRows, ...hyperRows, ...elysiumRows, ...aiRows].map(exploreIdentityKey));
  const recent = (await recentRead).filter(item => wants(item.chainId) && owned(item.row.creator));
  const recentRows = recent.map(item => ({ ...item.row, chainId: item.chainId, mode: "module" as const,
    category: "custom" as const, confirmation: "confirmed" as const }));
  const known = new Set([...indexed, ...recentRows.map(exploreIdentityKey)]);
  const confirming = liveLaunchObservations(await observations).filter(row => wants(1) && owned(row.creator) && !known.has(exploreIdentityKey(row)) && isVisibleExploreQueryIdentityV1(row, 1, query)
    && !PUBLIC_EXPLORE_CATALOG_EXCLUSIONS_V1.some(hidden => hidden.tokenAddress.toLowerCase() === row.tokenAddress.toLowerCase() && hidden.launchId.toLowerCase() === row.launchId.toLowerCase()));
  // Receipt-backed launches need Codex data immediately too, not only after
  // the historical catalog catches up. Membership still comes from receipts.
  const fresh = [...recentRows, ...confirming, ...aiRows];
  await Promise.all(([1, 4663] as const).map(async chainId => {
    if (!needsCatalogMarkets || !wants(chainId)) return;
    const rows = fresh.filter(row => row.chainId === chainId && typeof row.poolId === "string" && marketPool.test(row.poolId));
    if (!rows.length) return;
    const values = await readCatalogMarkets(rows, chainId, requested => chainId === 1
      ? dependencies.ethereumMarkets(requested as { tokenAddress: string; poolId: string }[], 1, universeFor(1, rows))
      : dependencies.robinhoodMarkets(requested as (typeof rhRows)[number][], universeFor(4663, rows)));
    for (const row of rows) {
      const market = values.get(row.tokenAddress.toLowerCase());
      if (market) markets.set(exploreIdentityKey(row), market);
    }
  }));
  const values = new Map<string, number>();
  for (const [identity, market] of markets) {
    const value = filters.sort === "activity" ? market.volume24hUsd : coinValuation(market).value;
    if (value !== null && Number.isFinite(value) && value >= 0) values.set(identity, value);
  }
  const catalog = [...rhRows, ...ethRows, ...baseRows, ...hyperRows, ...elysiumRows, ...recentRows, ...confirming, ...aiRows];
  const belowFloor = filters.publicDiscovery ? readBelowExploreFloor(catalog, markets) : null;
  const visible = belowFloor
    ? catalog.filter(row => isListedExploreIdentity(row) && !belowFloor.has(exploreIdentityKey(row)))
    : catalog;
  const selection = selectUnifiedExplorePage(visible, page, query, filters, values, size);
  // Chronological reads outside public Explore need prices only for the selected page.
  if (!needsCatalogMarkets) {
    const selected = new Set(selection.items.map(exploreIdentityKey));
    await Promise.all(([1, 4663, 8453, 999, 99901] as const).map(async chainId => {
      if (!wants(chainId)) return;
      const canonical = chainId === 1 ? eth.entries : chainId === 4663 ? rh.items : chainId === 99901 ? elysium.items : chainId === 999 ? hyperevm.items : base.items;
      const candidates = [...canonical, ...fresh.filter(row => row.chainId === chainId)]
        .filter(row => selected.has(exploreIdentityKey({ chainId, tokenAddress: row.tokenAddress }))
          && typeof row.poolId === "string" && marketPool.test(row.poolId));
      const rows = [...new Map(candidates.map(row => [row.tokenAddress.toLowerCase(), row])).values()];
      if (!rows.length) return;
      const result = await (chainId === 4663
        ? dependencies.robinhoodMarkets(rows as (typeof rh.items), universeFor(chainId, rows))
        : dependencies.ethereumMarkets(rows as { tokenAddress: string; poolId: string }[], chainId, universeFor(chainId, rows)))
        .catch(() => new Map<string, RobinhoodCoinMarket>());
      const chainMarkets = chainId === 1 ? ethMarkets : chainId === 4663 ? rhMarkets : chainId === 99901 ? elysiumMarkets : chainId === 999 ? hyperMarkets : baseMarkets;
      for (const [address, market] of result) {
        chainMarkets.set(address, market);
        markets.set(exploreIdentityKey({ chainId, tokenAddress: address }), market);
      }
    }));
  }
  const symbols = new Map([...catalogSymbols, ...[...rhRows, ...ethRows, ...baseRows, ...hyperRows, ...elysiumRows, ...recentRows, ...confirming, ...aiRows].map(row => [exploreIdentityKey(row), row.symbol] as const)]);
  // Pair identity belongs to the launch, and survives optional price expiry.
  // Resolve catalog tickers on the same chain before using the exact pool observation.
  const items = selection.items.map(row => {
    const market = markets.get(exploreIdentityKey(row));
    const pair = launchPresentationDetails(row, row.chainId, market).pair;
    if (!pair) return row;
    const quoteSymbol = symbols.get(exploreIdentityKey({ chainId: row.chainId, tokenAddress: pair.address }));
    const resolved = launchPresentationDetails({ ...row, quoteAsset: pair.address,
      quoteSymbol: ("quoteSymbol" in row ? row.quoteSymbol : null) || quoteSymbol }, row.chainId, market).pair;
    return resolved && !resolved.label.startsWith("0x")
      ? { ...row, quoteAsset: resolved.address, quoteSymbol: resolved.label } : row;
  });
  const selectedKeys = new Set(selection.items.map(exploreIdentityKey));
  const selectedRh = rhRows.filter(row => selectedKeys.has(exploreIdentityKey(row)));
  const selectedEth = selection.items.filter(row => row.chainId === 1);
  const selectedRecentRh = recent.filter(item => item.chainId === 4663 && selectedKeys.has(exploreIdentityKey({ chainId: item.chainId, tokenAddress: item.row.tokenAddress })));
  const [ethMetadata, approved, [rhMetadata, rhPresentations]] = await Promise.all([
    readCodexTokenMetadata(selectedEth.map(row => row.tokenAddress), 1),
    readApprovedLaunchPresentations(selectedEth,1).catch(() => new Map()),
    readCodexTokenMetadata([...selectedRh, ...selectedRecentRh.map(item => item.row)].map(row => row.tokenAddress), 4663)
      .then(async metadata => [metadata, await dependencies.robinhoodPresentations(selectedRh, rhMarkets, metadata)
        .catch(() => selectedRh.map(row => ({ tokenAddress: row.tokenAddress,
          ...mergeCoinMetadata({ imageUrl: null, description: null, links: [] }, metadata.get(row.tokenAddress.toLowerCase())),
          market: rhMarkets.get(row.tokenAddress.toLowerCase()) ?? null })))] as const),
  ]);
  const metadata = new Map(eth.entries.map(entry => [exploreIdentityKey({ chainId: 1, tokenAddress: entry.tokenAddress }), entry]));
  const recentMetadata = new Map(recent.map(item => [exploreIdentityKey({ chainId: item.chainId, tokenAddress: item.row.tokenAddress }), item.presentation]));
  const presentations = [
    ...[...base.presentations, ...hyperevm.presentations, ...elysium.presentations].filter(row => selectedKeys.has(exploreIdentityKey(row)))
      .map(row => ({ ...row, market: markets.get(exploreIdentityKey(row)) ?? null })),
    ...rhPresentations.map(presentation => ({ ...presentation, chainId: 4663 as const })),
    ...selectedEth.map(row => {
      const entry = metadata.get(exploreIdentityKey(row));
      const aiCoin = aiMetadata.get(exploreIdentityKey(row));
      const saved = aiCoin ? {imageUrl:aiCoin.imageUrl,description:aiCoin.description,links:[]} : recentMetadata.get(exploreIdentityKey(row));
      return { chainId: 1 as const, tokenAddress: row.tokenAddress,
        ...mergeCoinMetadata(mergeCoinMetadata(saved ?? { imageUrl: entry?.imageUrl ?? null, description: entry?.description ?? null,
          links: (entry?.links ?? []).map(link => ({ label: link.kind, url: link.url })) }, approved.get(row.tokenAddress.toLowerCase())), ethMetadata.get(row.tokenAddress.toLowerCase())),
        market: markets.get(exploreIdentityKey(row)) ?? null };
    }),
    ...selectedRecentRh.map(item => ({ ...item.presentation,
      ...mergeCoinMetadata(item.presentation, rhMetadata.get(item.row.tokenAddress.toLowerCase())),
      market: markets.get(exploreIdentityKey({ chainId: item.chainId, tokenAddress: item.row.tokenAddress })) ?? null,
    })),
  ];
  const enrichedItems = items.map(row => {
    const details = row.chainId === 8453 || row.chainId === 999 || row.chainId === 99901 ? undefined : (row.chainId === 1 ? ethMetadata : rhMetadata).get(row.tokenAddress.toLowerCase());
    return { ...row, name: row.name || details?.name || null, symbol: row.symbol || details?.symbol || null };
  });
  presentations.push(...aiRows.filter(row=>row.chainId===4663 && selectedKeys.has(exploreIdentityKey(row))).map(row=>({
    chainId:4663 as const,tokenAddress:row.tokenAddress,imageUrl:row.imageUrl,description:row.description,links:[],market:markets.get(exploreIdentityKey(row))??null,
  })));
  return { scope: "all" as const, status: status === "unavailable" && (fresh.length || (ai.status === "archived" && aiRows.length)) ? "partial" as const : status, sources, sourceEvidence: { robinhood: rh.sourceEvidence, ethereum: eth.sourceEvidence, base: base.sourceEvidence, hyperevm: hyperevm.sourceEvidence, elysium: elysium.sourceEvidence,
    ...(ai.status === "archived" ? { customAIArchive: { updatedAt: ai.updatedAt } } : {}) },
    updatedAt, ...selection, items: enrichedItems, presentations };
}
