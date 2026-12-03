// Public projection contracts from the chain-specific Explore routes and readers.
import { DEFAULT_EXPLORE_FILTERS, LAUNCH_SORT_OPTIONS } from "./robinhood-explore-filters";
type Schema = Record<string, unknown>;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const object = (properties: Record<string, Schema>, required = Object.keys(properties)) =>
  ({ type: "object", properties, required, additionalProperties: false });
const nullable = (schema: Schema) => ({ anyOf: [schema, { type: "null" }] });
const array = (items: Schema) => ({ type: "array", items });
const text = { type: "string" };
const integer = { type: "integer", minimum: 0 };
const timestamp = { type: "string", format: "date-time" };
const address = ref("EthereumAddress");
const hash = ref("Hex32");
const block = ref("CanonicalUint256");
const checkpoint = nullable(object({ number: block, hash }));
const sourceStatus = { enum: ["current", "last-known-good", "unavailable"] };
const page = object({ number: { type: "integer", minimum: 1 }, size: { enum: [6, 8, 10, 50] },
  totalItems: integer, totalPages: integer, hasMore: { type: "boolean" },
  matchingItems: { ...integer, description: "Query and filter matches. Present when the persistent pin does not match, so it is not counted as a search result." },
}, ["number", "size", "totalItems", "totalPages", "hasMore"]);
const market = nullable(object({ poolId: text, priceUsd: nullable({ type: "number" }),
  marketCapUsd: nullable({ type: "number" }), liquidityUsd: nullable({ type: "number" }),
  volume24hUsd: nullable({ type: "number" }), change24hPercent: nullable({ type: "number" }),
  observedAt: timestamp, sourceUrl: text,
  fdvUsd: nullable({ type: "number" }), valuationKind: { enum: ["market-cap", "fdv"] },
  source: { enum: ["codex", "dexscreener", "uniswap-v4", "geckoterminal"] }, blockNumber: block, blockHash: hash,
  quoteAsset: object({ address, symbol: nullable(text) }),
}, ["poolId", "priceUsd", "marketCapUsd", "liquidityUsd", "volume24hUsd", "change24hPercent", "observedAt", "sourceUrl"]));
const presentation = (marketSchema: Schema) => object({ tokenAddress: address,
  imageUrl: nullable(text), description: nullable(text),
  links: array(object({ label: text, url: text })), market: marketSchema });

const ethereumSource = nullable(object({ source: { enum: ["codex-classic-launches", "canonical-classic-launcher-rpc", "canonical-launch-stamp-router"] },
  asOfBlock: block, asOfBlockHash: hash, commitment: ref("Sha256Digest"), generatedAt: timestamp,
  releaseDigest: ref("Sha256Digest"), provider: { enum: ["codex", "rpc"] }, observedAt: timestamp }, ["source", "asOfBlock", "asOfBlockHash", "commitment", "generatedAt"]));
const ethereumProvenance = { oneOf: [
  object({ schemaVersion: { const: "programmable.explore-launch-category-provenance.v1" },
    category: { const: "classic" }, source: { const: "canonical-launch-read-model" },
    recordId: text, modelId: nullable(text), modelVersion: nullable(text) }),
  object({ schemaVersion: { const: "programmable.explore-launch-category-provenance.v1" },
    category: { enum: ["classic", "custom"] }, source: { const: "canonical-launch-stamp-router" },
    launchId: hash, stampHash: hash, routerAddress: address, transactionHash: hash, blockHash: hash,
    blockNumber: block, transactionIndex: integer, logIndex: integer }),
] };
const ethereumItem = object({ launchId: text, tokenAddress: address, hookAddress: address,
  creator: address, transactionHash: hash, blockNumber: block, launchedAt: text,
  name: text, symbol: text, decimals: nullable({ type: "integer" }),
  category: { enum: ["classic", "custom"] }, provenance: ethereumProvenance },
["launchId", "tokenAddress", "hookAddress", "launchedAt", "name", "symbol", "decimals", "category", "provenance"]);
const confirmingEthereumItem = {
  ...object({ chainId: { const: 1 }, confirmation: { const: "confirming" }, observationExpiresAt: integer,
    category: { const: "custom" }, mode: { enum: ["module", "custom"] }, launchId: hash,
    tokenAddress: address, hookAddress: address, creator: address, transactionHash: hash,
    blockNumber: block, blockHash: hash, poolId: hash, quoteAsset: address,
    launchedAt: timestamp, name: nullable(text), symbol: nullable(text), decimals: nullable(integer) }),
  description: "Display-only receipt observation from two independent Ethereum providers. Expires at observationExpiresAt (Unix milliseconds). Not finalized provenance or authorization to trade. Replaced by the canonical item after verification.",
};
const robinhoodItem = object({
  routerAddress: nullable(address), launchId: text,
  tokenAddress: { ...address, description: "Address used by the Coin route. For a projected launch without a primary asset, this identifies the first declared component and does not imply an ERC-20 role." },
  hookAddress: nullable(address),
  creator: address, poolManager: nullable(address), poolId: nullable(hash), stampHash: nullable(hash),
  transactionHash: hash, blockNumber: block, blockHash: hash, logIndex: integer,
  launchedAt: nullable(timestamp), name: nullable(text), symbol: nullable(text), decimals: nullable({ type: "integer" }),
  sourceKind: { enum: ["module-native-v1", "module-native-v2", "module-engine-v1", "module-foundation-v1", "multi-role-v2", "custom-launch-plan-v1"] },
  factoryVersion: { enum: ["v1", "v2", "v3"] }, feeLedgerAddress: address, metadataHash: hash, compositionHash: hash,
  primaryAssetAddress: nullable(address),
  launchProjection: { $ref: "https://programmable.market/openapi/custom-launch-v4.2.json#/components/schemas/LaunchProjectionV1" },
  sourceAddress: address, sourceReleaseDigest: hash, recipeHash: hash, runtime: address,
  launchKey: hash, verificationDigest: hash, modulePackageIds: array(hash), moduleFamilyIds: array(hash),
  economicsPolicyId: text, protocolFeeBps: { enum: [10, 30] }, authorPoolFeeBps: { enum: [0, 20] },
  platformFeeBps: { enum: [10, 30] }, feeEligibleFamilyIds: array(hash),
  engineAddress: address, engineRevisionId: hash, engineFamilyId: hash, engineManifestHash: hash,
  engineRuntimeCodeHash: hash, tokenRuntimeCodeHash: hash, quoteAsset: address, quoteDecimals: integer,
  configurationHash: hash, constructorHash: hash, initCodeHash: hash, planHash: hash, resourcesHash: hash,
  primaryMarket: nullable(object({ kind: { const: "uniswap-v4" }, chainId: { const: 4663 },
    launchId: hash, poolManager: address, poolId: hash, quoteAsset: address, primaryToken: address,
    hook: address, initialTick: { type: "integer" } })),
}, ["routerAddress", "launchId", "tokenAddress", "hookAddress", "creator", "poolManager", "poolId", "stampHash",
  "transactionHash", "blockNumber", "blockHash", "logIndex", "launchedAt", "name", "symbol", "decimals"]);
const robinhoodSource = object({ source: { const: "canonical-launch-stamp-router" }, sourceAddress: address,
  binding: text, startBlock: block, cursor: checkpoint, finalizedBlock: block, updatedAt: timestamp,
  checkedAt: timestamp, checkedThrough: object({ number: block, hash }) },
["source", "sourceAddress", "binding", "startBlock", "cursor", "finalizedBlock", "updatedAt"]);
const moduleSourceFields = { sourceAddress: address, releaseDigest: hash, startBlock: block, cursor: checkpoint,
  finalizedBlock: block, updatedAt: timestamp, archivedThroughCheckpoint: { const: true } };
const requiredModuleFields = ["source", "sourceAddress", "releaseDigest", "startBlock", "cursor", "finalizedBlock", "updatedAt"];
const moduleSource = { oneOf: [
  object({ source: { enum: ["module-native-v1", "module-native-v2", "module-engine-v1"] }, ...moduleSourceFields }, requiredModuleFields),
  object({ source: { const: "module-foundation-v1" }, factoryVersion: { enum: ["v1", "v2", "v3"] },
    ...moduleSourceFields }, [...requiredModuleFields, "factoryVersion"]),
] };
const launchProjectionSource = nullable(object({
  sourceUrl: { const: "https://api.programmable.market/v4/chains/4663/finalized-launch-projections" },
  updatedAt: timestamp, nextCursor: nullable(text),
  completedAt: { ...nullable(timestamp), description: "Last fully verified traversal. Background page progress does not renew this timestamp." },
  verifiedUnchangedAt: { ...timestamp, description: "Time when the complete feed revision still matched the verified traversal." },
}, ["sourceUrl", "updatedAt", "nextCursor"]));
const baseItem = object({
  chainId: { const: 8453 }, mode: { const: "custom" }, category: { const: "custom" },
  launchId: hash, resourceId: text, tokenAddress: address, hookAddress: address, creator: address,
  transactionHash: hash, blockNumber: block, launchedAt: timestamp, name: text, symbol: text,
  decimals: { type: "null" }, poolId: hash,
  poolKey: object({ currency0: address, currency1: address,
    fee: { anyOf: [{ type: "integer", minimum: 0, maximum: 1000000 }, { const: 8388608 }] },
    tickSpacing: { type: "integer", minimum: 1, maximum: 32767 }, hooks: address }),
  quoteAsset: address, quoteSymbol: { enum: ["ETH", null] },
});
const basePresentation = presentation(market);
const finalizedFeedSource = (source: string, chainId: string) => object({
  source: { const: source }, generatedAt: timestamp, chainId: { const: chainId }, records: integer,
  freshness: { enum: ["current", "last-known-good"] }, retainedRecords: integer,
  quality: object({ status: { enum: ["complete", "partial"] }, sourceRowCount: integer,
    publishedRowCount: integer, quarantinedRowCount: integer,
    diagnostics: array(object({ rowIndex: integer, code: { const: "FINALIZED_ROW_QUARANTINED" } })) }),
});

export const chainExploreSchemas = {
  HyperEvmExplorePage: object({chainId:{const:999},status:{enum:["ready","partial","stale"]},updatedAt:timestamp,items:{...array(object({...baseItem.properties,chainId:{const:999},quoteSymbol:{enum:["HYPE",null]}})),maxItems:50},page,
    sourceEvidence:finalizedFeedSource("hyperevm-finalized-custom-launch-feed-v1", "999"),
    presentations:{...array(object({...basePresentation.properties,chainId:{const:999}})),maxItems:50}}),
  BaseExplorePage: object({ chainId: { const: 8453 }, status: { enum: ["ready", "partial", "stale"] },
    updatedAt: timestamp, items: { ...array(baseItem), maxItems: 50 }, page,
    sourceEvidence: finalizedFeedSource("base-finalized-custom-launch-feed-v1", "8453"),
    presentations: { ...array(object({ ...basePresentation.properties, chainId: { const: 8453 } })), maxItems: 50 } }),
  EthereumExplorePage: object({ chainId: { const: 1 }, status: { enum: ["ready", "partial", "stale", "unavailable"] },
    sources: object({ classic: sourceStatus, custom: sourceStatus }),
    sourceEvidence: object({ classic: ethereumSource, custom: ethereumSource }), updatedAt: nullable(timestamp),
    items: { ...array({ oneOf: [ethereumItem, confirmingEthereumItem] }), maxItems: 50 }, presentations: { ...array(presentation(market)), maxItems: 50 }, page }),
  RobinhoodExplorePage: object({ chainId: { const: 4663 }, status: { enum: ["ready", "syncing", "stale", "unavailable"] },
    updatedAt: nullable(timestamp), items: { ...array(robinhoodItem), maxItems: 50 }, page,
    sourceEvidence: nullable(object({ router: robinhoodSource, modules: array(moduleSource), launchProjections: launchProjectionSource })),
    presentations: { ...array(presentation(market)), maxItems: 50 } }),
  ChainExploreInvalidQuery: object({ error: { const: "invalid_query" } }),
  EthereumExploreUnavailable: object({ error: { const: "Launches are temporarily unavailable" }, status: { const: "unavailable" } }),
} as const;

const response = (schema: Schema, description: string) => ({ description, content: { "application/json": { schema } } });
const statusPage = (name: string, statuses: readonly string[]) => ({ allOf: [ref(name), { properties: { status: { enum: statuses } } }] });
const parameters = (chain: "ethereum" | "robinhood") => [
  { name: "page", in: "query", schema: { type: "integer", minimum: 1, maximum: 999999, default: 1 },
    description: "A positive decimal page number, at most six digits. The reader clamps it to the available pages." },
  { name: "pageSize", in: "query", schema: { type: "integer", enum: [6, 8, 10, 50], default: chain === "ethereum" ? 10 : 50 } },
  { name: "q", in: "query", schema: { type: "string", maxLength: 128, default: "" }, description: "Search text, at most 128 UTF-16 code units." },
  { name: "sort", in: "query", schema: { type: "string", enum: chain === "ethereum" ? ["newest", "oldest"] : LAUNCH_SORT_OPTIONS.map(option => option.value),
    default: chain === "ethereum" ? "newest" : DEFAULT_EXPLORE_FILTERS.sort } },
  { name: "mode", in: "query", schema: { type: "string", enum: chain === "ethereum" ? ["all", "classic", "custom"] : ["all", "module", "custom"], default: "all" },
    description: "Filter published launch sources in this presentation feed. These values do not restrict module source submissions." },
];
const headers = (statuses: readonly string[], cache: readonly string[]) => ({
  "X-Programmable-Indexing-Status": { schema: { enum: statuses } },
  "Cache-Control": { schema: { enum: cache } },
});
export const chainExplorePaths = {
  "/api/explore/hyperevm": { get: {
    operationId: "listHyperEvmExploreLaunches", summary: "Read HyperEVM Custom Launch pages",
    description: "Reads the complete finalized HyperEVM Custom Launch feed before filtering and paging. ready means the feed is current and complete; partial means some source rows were quarantined; stale means a previously verified feed is retained. Freshness, quality and retained record counts are reported separately in sourceEvidence. Records include chain-qualified identities, pool keys and transaction hashes. Optional market values are separate observations. HyperEVM Module Mode is unavailable. Follow /v4/chains/999/finalized-custom-launches cursors on api.programmable.market for machine indexing; this presentation page is not a complete archive or proof of tradability. Unknown or repeated query parameters and chain overrides are rejected.",
    tags: ["Discovery"], security: [], parameters: parameters("ethereum"), responses: {
      "200": { ...response(ref("HyperEvmExplorePage"), "Current or saved verified HyperEVM launch identities."),
        headers: headers(["ready", "partial", "stale"], ["public, max-age=0, s-maxage=15", "no-store"]) },
      "400": response(ref("ChainExploreInvalidQuery"), "Unsupported, duplicated or out-of-range query."),
      "503": response(ref("EthereumExploreUnavailable"), "No usable finalized HyperEVM feed or a read failure. The response is not cached."),
    },
  } },
  "/api/explore/base": { get: {
    operationId: "listBaseExploreLaunches", summary: "Read Base Custom Launch pages",
    description: "Reads the complete finalized Base Custom Launch feed before filtering and paging. ready means the feed is current and complete; partial means some source rows were quarantined; stale means a previously verified feed is retained. Freshness, quality and retained record counts are reported separately in sourceEvidence. Records include chain-qualified identities, pool keys and transaction hashes. Optional market values are separate observations. Base Module Mode is unavailable. Follow /v4/chains/8453/finalized-custom-launches cursors on api.programmable.market for machine indexing; this presentation page is not a complete archive or proof of tradability. Unknown or repeated query parameters and chain overrides are rejected.",
    tags: ["Discovery"], security: [], parameters: parameters("ethereum"), responses: {
      "200": { ...response(ref("BaseExplorePage"), "Current or saved verified Base launch identities."),
        headers: headers(["ready", "partial", "stale"], ["public, max-age=0, s-maxage=15", "no-store"]) },
      "400": response(ref("ChainExploreInvalidQuery"), "Unsupported, duplicated or out-of-range query."),
      "503": response(ref("EthereumExploreUnavailable"), "No usable finalized Base feed or a read failure. The response is not cached."),
    },
  } },
  "/api/explore/ethereum": { get: {
    operationId: "listEthereumExploreLaunches", summary: "Read Ethereum launch pages",
    description: "Combines the verified Classic catalog and finalized Ethereum Router identities. ready means both sources are current; partial means one source is unavailable; stale means a saved source is being used. No source yields unavailable. updatedAt is the oldest included source observation. Market values are null. Unknown or repeated query parameters are rejected; no chain override is accepted. This presentation feed is not a complete archive or proof of tradability.",
    tags: ["Discovery"], security: [], parameters: [...parameters("ethereum"), {
      name: "view", in: "query", schema: { type: "string", enum: ["live", "indexed"], default: "live" },
      description: "Use indexed to count and page only verified catalog identities. The live view can include confirming receipts as they become available.",
    }], responses: {
      "200": { ...response(statusPage("EthereumExplorePage", ["ready", "partial", "stale"]), "Current, partial or saved verified identities."),
        headers: {
          ...headers(["ready", "partial", "stale"], ["public, max-age=0, s-maxage=15", "no-store"]),
          "X-Programmable-Explore-View": { schema: { enum: ["live", "indexed"] } },
        } },
      "400": response(ref("ChainExploreInvalidQuery"), "Unsupported, duplicated or out-of-range query."),
      "503": { ...response({ oneOf: [statusPage("EthereumExplorePage", ["unavailable"]), ref("EthereumExploreUnavailable")] }, "No usable source, or a source conflict/read failure."),
        headers: headers(["unavailable"], ["no-store"]) },
    },
  } },
  "/api/explore/robinhood": { get: {
    operationId: "listRobinhoodExploreLaunches", summary: "Read Robinhood Chain launch pages",
    description: "Reads the saved verified Custom Router, exact Module Mode release indexes and finalized launch projections. Projected launches may have no primary asset or market; their original source, assurance and provider states remain separate. ready requires finalized block coverage and a whole-feed observation within five minutes. A completed traversal or a verified unchanged feed revision supplies that observation. syncing means an admitted source is still catching up without completed coverage; stale means an observation is over five minutes old; unavailable means the snapshot cannot be read. updatedAt is the oldest active observation. Archived module releases retain their rows, timestamps and finalized checkpoints under archivedThroughCheckpoint. Incomplete module checkpoints still count toward index health. Optional market observations drive highest/lowest sorting. Activity sorts by observed USD trading volume over the last 24 hours; missing values sort after known values. The verified main token retains the first slot on every page, independently of the query and mode. It is counted once in totalItems; matchingItems excludes the pin when it does not match the query or mode. Public reads do not fall through to RPC indexing. Unknown or repeated query parameters are rejected; no chain override is accepted. This presentation feed is not a complete archive or a publication authority.",
    tags: ["Discovery"], security: [], parameters: parameters("robinhood"), responses: {
      "200": { ...response(statusPage("RobinhoodExplorePage", ["ready", "syncing", "stale"]), "Verified saved launch identities with optional presentations and markets."),
        headers: headers(["ready", "syncing", "stale"], ["public, max-age=0, s-maxage=15, stale-while-revalidate=30", "no-store"]) },
      "400": response(ref("ChainExploreInvalidQuery"), "Unsupported, duplicated or out-of-range query."),
      "503": { ...response(statusPage("RobinhoodExplorePage", ["unavailable"]), "No usable saved index. The response retains the empty page envelope."),
        headers: headers(["unavailable"], ["no-store"]) },
    },
  } },
} as const;
