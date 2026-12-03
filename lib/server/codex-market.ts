import "server-only";
import { unstable_cache } from "next/cache";
import { CODEX_CHART_RANGES, marketAddress, marketPool, marketNumber, marketObject, parseCodexBars, type CodexChart, type CodexChartRange } from "@/lib/market/codex";
import type { RobinhoodCoinMarket } from "@/lib/robinhood-presentation";
import { readBoundedUtf8BodyV1 } from "./custom-launch/bounded-utf8-body-v1";
import { geckoMarketEnabled, readGeckoMarkets, readGeckoChart } from "./geckoterminal-market";

const endpoint = "https://graph.codex.io/graphql";
// Explore refreshes can happen every 30 seconds. Keep provider observations
// long enough that those refreshes never turn into a provider polling loop.
const MARKET_OBSERVATION_TTL_MS = 900_000;
const PROVIDER_FAILURE_BACKOFF_MS = 300_000;
// A cold catalog can contain thousands of verified identities. Keep one
// Explore read bounded even when the provider cache is cold; later reads fill
// the same stable batches without turning a page refresh into an unbounded
// request fan-out.
const MAX_MARKET_PROVIDER_BATCHES_PER_READ = 20;
const MAX_CONCURRENT_MARKET_BUCKETS = 3;
// Address-sorted slices shift every time a new token is inserted. Stable
// buckets keep a new launch from invalidating the provider cache for the
// entire catalog and make a cold refresh spend at most one new batch.
// Keep network-specific partitions stable while filling the provider's 100-row
// batches. Twenty sparse buckets multiplied small-chain refresh costs.
const MARKET_BATCH_BUCKETS: Readonly<Record<number, number>> = { 1: 20, 4663: 4, 8453: 1, 999: 1, 99901: 1 };
const marketQuery = `query Markets($tokens:[String],$pairs:[String]) {
 filterTokens(tokens:$tokens,limit:100,useAggregatedStats:true) { results { token { address networkId } priceUSD marketCap circulatingMarketCap volume24 change24 } }
 filterPairs(pairs:$pairs,limit:100) { results { liquidity pair { address networkId token0 token1 token0Data { address networkId symbol } token1Data { address networkId symbol } } } }
}`;
// Fixed windows are already below the provider's point limit. countback overrides from.
const barsQuery = `query Chart($symbol:String!,$from:Int!,$to:Int!,$resolution:String!) { getTokenBars(symbol:$symbol,from:$from,to:$to,resolution:$resolution,currencyCode:USD,removeEmptyBars:false,removeLeadingNullValues:true) { t c s token {address networkId} } }`;
let providerRetryAt = 0;
function pauseProvider(seconds: number) {
  providerRetryAt = Math.max(providerRetryAt, Date.now() + Math.min(900, Math.max(1, Number.isFinite(seconds) ? seconds : 15)) * 1_000);
}

export function codexQuery(query: string, variables: Record<string, unknown>) {
  // All consumers share a request, including metadata and analytics reads.
  return sharedRead(`provider:${JSON.stringify([query, variables])}`, () => fetchCodexQuery(query, variables));
}

async function fetchCodexQuery(query: string, variables: Record<string, unknown>) {
  const key = process.env.CODEX_API_KEY?.trim();
  if (!key || Date.now() < providerRetryAt) throw new Error("Market data unavailable");
  const signal = AbortSignal.timeout(8_000);
  const startedAt = Date.now();
  const operation = /query\s+(Markets|Chart|TokenMetadata|LaunchDiscovery)\b/u.exec(query)?.[1] ?? "Other";
  let httpStatus = 0;
  let response: Response;
  try {
    response = await fetch(endpoint, { method: "POST", headers: { Authorization: key, "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }), cache: "no-store", redirect: "error", signal });
    httpStatus = response.status;
  } catch {
    pauseProvider(5);
    throw new Error("Market data unavailable");
  } finally {
    // Count actual provider requests, not cache hits. Never log query text,
    // variables, addresses, headers or provider response bodies.
    try { console.info("codex-provider-request", JSON.stringify({ operation, httpStatus,
      durationMs: Date.now() - startedAt })); } catch { /* Observability cannot fail a market read. */ }
  }
  if (!response.ok) {
    // A paused billing account affects every endpoint. Do not retry it per token or page.
    const retry = Number(response.headers.get("Retry-After"));
    pauseProvider(response.status === 401 || response.status === 402 || response.status === 403 || response.status === 429
      ? 600 : retry > 0 ? retry : response.status >= 500 ? 2 : 15);
    void response.body?.cancel();
    throw new Error("Market data unavailable");
  }
  const body: unknown = JSON.parse(await readBoundedUtf8BodyV1(response, 512_000, { signal }));
  // Provider errors may contain request context. Never forward them to the browser or logs.
  if (!marketObject(body) || !marketObject(body.data) || body.errors != null && (!Array.isArray(body.errors) || body.errors.length > 0)) {
    const errors = marketObject(body) && Array.isArray(body.errors) ? body.errors : [];
    for (const error of errors) if (marketObject(error) && marketObject(error.extensions)) {
      if (["OVER_CAPACITY", "TOO_MANY_REQUESTS"].includes(String(error.extensions.code))) {
        pauseProvider(Number(error.extensions.retryAfterSeconds) || 600);
      } else if (["UNAUTHENTICATED", "FORBIDDEN", "NOT_AUTHORIZED"].includes(String(error.extensions.code))) pauseProvider(600);
    }
    throw new Error("Market data unavailable");
  }
  return body.data;
}

type Identity = { tokenAddress: string; poolId: string };
type MarketRead = Promise<RobinhoodCoinMarket | undefined>;
const marketReads = new Map<string, MarketRead>();
const marketObservations = new Map<string, { expiresAt: number; market?: RobinhoodCoinMarket }>();
const marketIdentity = (token: Identity, chainId: number) => `${chainId}:${token.tokenAddress}:${token.poolId}`;
const copyMarket = (market: RobinhoodCoinMarket): RobinhoodCoinMarket => ({ ...market,
  ...(market.quoteAsset ? { quoteAsset: { ...market.quoteAsset } } : {}),
});
const pending = new Map<string, Promise<unknown>>();
const failedUntil = new Map<string, number>();

function marketBucket(address: string, chainId: number) {
  return Number.parseInt(address.slice(2, 10), 16) % MARKET_BATCH_BUCKETS[chainId];
}

// Coalesce cold reads and briefly back off failures, without automatic provider retries.
async function sharedRead<T>(key: string, read: () => Promise<T>): Promise<T> {
  const active = pending.get(key);
  if (active) return active as Promise<T>;
  if ((failedUntil.get(key) ?? 0) > Date.now()) throw new Error("Market data unavailable");
  const request = read();
  pending.set(key, request);
  try { return await request; }
  catch {
    failedUntil.delete(key); failedUntil.set(key, Date.now() + PROVIDER_FAILURE_BACKOFF_MS);
    if (failedUntil.size > 200) failedUntil.delete(failedUntil.keys().next().value!);
    throw new Error("Market data unavailable");
  } finally { pending.delete(key); }
}

async function fetchMarkets(identities: readonly Identity[], chainId: number) {
  const addresses = identities.map(token => token.tokenAddress);
  const pools = [...new Set(identities.map(token => token.poolId))];
  const data = await codexQuery(marketQuery, { tokens: addresses.map(address => `${address}:${chainId}`), pairs: pools.map(pool => `${pool}:${chainId}`) });
  if (!marketObject(data.filterTokens) || !Array.isArray(data.filterTokens.results) || data.filterTokens.results.length > 100) throw new Error("Market data unavailable");
  const liquidity = new Map<string, { tokens: string[]; symbols: (string | null)[]; usd: number | null }>();
  if (marketObject(data.filterPairs) && Array.isArray(data.filterPairs.results) && data.filterPairs.results.length <= 100) {
    for (const row of data.filterPairs.results) {
      if (!marketObject(row) || !marketObject(row.pair)) continue;
      const pair = row.pair;
      if (typeof pair.address !== "string" || !marketPool.test(pair.address) || pair.networkId !== chainId
        || typeof pair.token0 !== "string" || !marketAddress.test(pair.token0) || typeof pair.token1 !== "string" || !marketAddress.test(pair.token1)) continue;
      const pool = pair.address.toLowerCase();
      if (!pools.includes(pool) || liquidity.has(pool)) throw new Error("Invalid pool identity");
      const tokens = [pair.token0.toLowerCase(), pair.token1.toLowerCase()];
      const symbols = [pair.token0Data, pair.token1Data].map((token, index) => {
        if (!marketObject(token) || typeof token.address !== "string" || token.address.toLowerCase() !== tokens[index]
          || token.networkId !== chainId || typeof token.symbol !== "string") return null;
        const symbol = token.symbol.trim();
        return symbol.length > 0 && symbol.length <= 32 && !/[\p{Cc}\p{Cf}]/u.test(symbol) ? symbol : null;
      });
      liquidity.set(pool, { tokens, symbols, usd: marketNumber(row.liquidity) });
    }
  }
  const observedAt = new Date().toISOString();
  const entries: [string, Omit<RobinhoodCoinMarket, "poolId">][] = [];
  const seen = new Set<string>();
  for (const row of data.filterTokens.results) {
    if (!marketObject(row) || !marketObject(row.token) || typeof row.token.address !== "string" || row.token.networkId !== chainId) throw new Error("Invalid market identity");
    const address = row.token.address.toLowerCase();
    if (!addresses.includes(address) || seen.has(address)) throw new Error("Invalid market identity");
    seen.add(address);
    const priceUsd = marketNumber(row.priceUSD);
    if (priceUsd === null || priceUsd <= 0) continue;
    // A positive token price with unknown/zero provider supply is not a measured zero-dollar valuation.
    const circulating = marketNumber(row.circulatingMarketCap), total = marketNumber(row.marketCap);
    const marketCapUsd = circulating !== null && circulating > 0 ? circulating : null;
    const fdvUsd = total !== null && total > 0 ? total : null;
    const change = marketNumber(row.change24, true);
    const pool = liquidity.get(identities.find(token => token.tokenAddress === address)!.poolId);
    const quoteAddress = pool?.tokens.includes(address) ? pool.tokens.find(token => token !== address) : undefined;
    entries.push([address, { source: "codex", priceUsd, marketCapUsd, fdvUsd,
      ...(quoteAddress ? { quoteAsset: { address: quoteAddress, symbol: pool!.symbols[pool!.tokens.indexOf(quoteAddress)] } } : {}),
      valuationKind: marketCapUsd !== null ? "market-cap" : "fdv", liquidityUsd: pool?.tokens.includes(address) ? pool.usd : null,
      volume24hUsd: marketNumber(row.volume24), change24hPercent: change === null ? null : change * 100,
      observedAt, sourceUrl: "https://www.codex.io/" }]);
  }
  // Empty results are observations too. Keep their age so an unpriced token
  // does not force another paid query on every page or catalog refresh.
  return { entries, observedAt };
}

type MarketBatch = Awaited<ReturnType<typeof fetchMarkets>>;
const marketBatches = new Map<string, MarketBatch>();
function currentMarkets(value: MarketBatch) {
  const age = Date.now() - Date.parse(value.observedAt);
  return Number.isFinite(age) && age >= 0 && age < MARKET_OBSERVATION_TTL_MS;
}
function freshMarkets(identities: readonly Identity[], chainId: number) {
  const key = `market-source:${chainId}:${JSON.stringify(identities)}`;
  const saved = marketBatches.get(key);
  if (saved && currentMarkets(saved)) return Promise.resolve(saved);
  return sharedRead(key, async () => {
    const value = await fetchMarkets(identities, chainId);
    marketBatches.delete(key); marketBatches.set(key, value);
    while (marketBatches.size > 128) marketBatches.delete(marketBatches.keys().next().value!);
    return value;
  });
}
const cachedMarkets = unstable_cache(freshMarkets, ["codex-token-markets-v6"], { revalidate: 900 });

async function readMarketBatch(identities: readonly Identity[], chainId: number) {
  const cached = await cachedMarkets(identities, chainId);
  // Next serves an expired observation while its background refresh runs.
  // Join that same source read instead of turning a refresh into missing prices.
  const value = currentMarkets(cached) ? cached : await freshMarkets(identities, chainId);
  if (!currentMarkets(value)) throw new Error("Market data unavailable");
  return value;
}

/** Only enrich identities supplied by the verified launch catalog. No provider token becomes a launch. */
export async function readCodexMarkets(tokens: readonly Identity[], chainId = 4663, options: { universe?: readonly Identity[] } = {}): Promise<Map<string, RobinhoodCoinMarket>> {
  if (![1, 4663, 8453, 999, 99901].includes(chainId) || tokens.some(token => !marketAddress.test(token.tokenAddress) || !marketPool.test(token.poolId))) throw new Error("Invalid market request");
  if (tokens.length === 0 || (!process.env.CODEX_API_KEY?.trim() && !geckoMarketEnabled(chainId))) return new Map();
  const universe = options.universe ?? tokens;
  if (universe.length > 10_000 || universe.some(token => !marketAddress.test(token.tokenAddress) || !marketPool.test(token.poolId))) throw new Error("Invalid market universe");
  const requested = new Set(tokens.map(token => token.tokenAddress.toLowerCase()));
  const poolsByToken = new Map<string, string>();
  for (const token of [...universe, ...tokens]) {
    const address = token.tokenAddress.toLowerCase(), pool = token.poolId.toLowerCase();
    if (poolsByToken.has(address) && poolsByToken.get(address) !== pool) throw new Error("Ambiguous market identity");
    poolsByToken.set(address, pool);
  }
  const identities = [...poolsByToken].map(([tokenAddress, poolId]) => ({ tokenAddress, poolId }));
  if (geckoMarketEnabled(chainId) && (!process.env.CODEX_API_KEY?.trim() || Date.now() < providerRetryAt)) {
    return readGeckoMarkets(tokens, chainId);
  }
  const result = new Map<string, RobinhoodCoinMarket>();
  // One HTTP request for token stats and exact-pool liquidity per 100 verified
  // identities. Bucket membership is stable across catalog growth, so adding
  // a launch does not reshuffle every cached provider request.
  const deadline = Date.now() + 8_000;
  let providerBatches = 0;
  const buckets = identities.length <= 100
    ? [identities]
    : Array.from({ length: MARKET_BATCH_BUCKETS[chainId] }, () => [] as Identity[]);
  if (identities.length > 100) {
    for (const token of identities) buckets[marketBucket(token.tokenAddress, chainId)]!.push(token);
  }
  let nextBucket = 0;
  async function readBucket(bucket: Identity[]) {
    bucket.sort((a, b) => a.tokenAddress.localeCompare(b.tokenAddress));
    const reads = new Map<string, MarketRead>();
    const reuse = (token: Identity) => {
      const key = marketIdentity(token, chainId), observation = marketObservations.get(key);
      if (observation && Date.now() < observation.expiresAt) {
        if (observation.market) result.set(token.tokenAddress, copyMarket(observation.market));
      } else {
        marketObservations.delete(key);
        const active = marketReads.get(key);
        if (active) reads.set(token.tokenAddress, active);
      }
    };
    for (const token of bucket) reuse(token);
    // Always use complete stable batches. Removing the already priced tokens
    // from a batch changes the persistent cache key and re-bills the remainder.
    for (let index = 0; index < bucket.length && Date.now() < deadline
      && providerBatches < MAX_MARKET_PROVIDER_BATCHES_PER_READ; index += 100) {
      const batch = bucket.slice(index, index + 100);
      if (!batch.some(token => requested.has(token.tokenAddress))) continue;
      // Another caller can complete this batch while an earlier one is in
      // flight. Collect those observations before deciding it needs no read.
      for (const token of batch) reuse(token);
      const missing = batch.filter(token => !reads.has(token.tokenAddress)
        && !((marketObservations.get(marketIdentity(token, chainId))?.expiresAt ?? 0) > Date.now()));
      if (!missing.length) continue;
      providerBatches += 1;
      const batchRead = sharedRead(`markets:${chainId}:${JSON.stringify(batch)}`, () => readMarketBatch(batch, chainId))
        .then(observation => ({ ...observation, entries: new Map(observation.entries) }));
      for (const token of missing) {
        const key = marketIdentity(token, chainId);
        const request: MarketRead = batchRead.then(observation => {
          const value = observation.entries.get(token.tokenAddress);
          const observedAt = Date.parse(observation.observedAt), age = Date.now() - observedAt;
          if (!(age >= 0 && age <= MARKET_OBSERVATION_TTL_MS)) return;
          const market = value ? { ...value, poolId: token.poolId } : undefined;
          // Reuse catalog observations on coin pages without extending their age.
          // Chain and exact pool are part of the key; failures are never saved.
          if (age < MARKET_OBSERVATION_TTL_MS) {
            marketObservations.delete(key);
            marketObservations.set(key, { expiresAt: observedAt + MARKET_OBSERVATION_TTL_MS, market });
            while (marketObservations.size > 8_192) marketObservations.delete(marketObservations.keys().next().value!);
          }
          return market;
        }).finally(() => { if (marketReads.get(key) === request) marketReads.delete(key); });
        marketReads.set(key, request);
        reads.set(token.tokenAddress, request);
      }
      // Finish one batch per worker before starting another. Large buckets
      // must obey the same concurrency bound as a well-distributed catalog.
      await Promise.allSettled(missing.map(token => reads.get(token.tokenAddress)!));
    }
    const addresses = [...reads.keys()];
    const settled = await Promise.allSettled(reads.values());
    settled.forEach((read, index) => {
      if (read.status === "fulfilled" && read.value) result.set(addresses[index], copyMarket(read.value));
    });
  }
  // Three bounded workers prevent slow early buckets from consuming the whole
  // read deadline. Stable batches, the provider-call cap and shared reads stay
  // intact, so this does not turn navigation into extra paid refreshes.
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_MARKET_BUCKETS, buckets.length) }, async () => {
    while (nextBucket < buckets.length && Date.now() < deadline && providerBatches < MAX_MARKET_PROVIDER_BATCHES_PER_READ) {
      const bucket = buckets[nextBucket++]!;
      if (bucket.some(token => requested.has(token.tokenAddress))) await readBucket(bucket);
    }
  }));
  if (geckoMarketEnabled(chainId)) {
    const missing = tokens.filter(token => !result.has(token.tokenAddress.toLowerCase()));
    for (const [address, market] of await readGeckoMarkets(missing, chainId)) result.set(address, market);
  }
  return new Map([...result].filter(([address]) => requested.has(address)));
}

async function fetchChart(address: string, chainId: number, range: CodexChartRange): Promise<CodexChart> {
  const config = CODEX_CHART_RANGES[range];
  const bucket = Math.floor(Date.now() / config.refreshMs);
  const to = Math.floor(bucket * config.refreshMs / 1_000), from = to - config.seconds;
  const data = await codexQuery(barsQuery, { symbol: `${address.toLowerCase()}:${chainId}`, from, to, resolution: config.resolution });
  // The first candle can start just before the requested window at its resolution boundary.
  const earliest = from - config.candleSeconds;
  const points = parseCodexBars(data.getTokenBars, address.toLowerCase(), chainId, earliest, to);
  return { tokenAddress: address.toLowerCase(), chainId, range, points, source: "codex", observedAt: new Date().toISOString() };
}
const chartObservations = new Map<string, CodexChart>();
const freshChart = (address: string, chainId: number, range: CodexChartRange) => {
  const key = `chart-provider:${chainId}:${address}:${range}`;
  const previous = chartObservations.get(key);
  const ttl = previous?.points.length ? CODEX_CHART_RANGES[range].refreshMs : 120_000;
  if (previous && Date.now() - Date.parse(previous.observedAt) < ttl) return Promise.resolve(previous);
  return sharedRead(key, async () => {
    const chart = await fetchChart(address, chainId, range);
    chartObservations.delete(key); chartObservations.set(key, chart);
    while (chartObservations.size > 512) chartObservations.delete(chartObservations.keys().next().value!);
    return chart;
  });
};
// A stable key serves the previous observation while Next refreshes it.
// Putting the clock in the key forces a blocking cold read every minute.
const cachedChart = unstable_cache(freshChart, ["codex-token-bars-v5"], { revalidate: 30 });

function currentChart(chart: CodexChart) {
  const age = Date.now() - Date.parse(chart.observedAt);
  return Number.isFinite(age) && age >= 0 && age <= 180_000;
}

export async function readCodexChart(address: string, chainId: number, range: CodexChartRange, poolId?: string | null): Promise<CodexChart> {
  if (!marketAddress.test(address) || ![1, 4663, 8453, 999, 99901].includes(chainId) || !Object.hasOwn(CODEX_CHART_RANGES, range)) throw new Error("Invalid chart request");
  const normalized = address.toLowerCase();
  const fallback = poolId && marketPool.test(poolId) && geckoMarketEnabled(chainId) ? poolId : null;
  if (fallback && (!process.env.CODEX_API_KEY?.trim() || Date.now() < providerRetryAt)) return readGeckoChart(normalized, chainId, fallback, range);
  try {
    return await sharedRead(`chart:${chainId}:${normalized}:${range}`, async () => {
      const cached = await cachedChart(normalized, chainId, range);
      // Join the source read when Next's background refresh exceeds the display age.
      const chart = currentChart(cached) ? cached : await freshChart(normalized, chainId, range);
      if (!currentChart(chart)) throw new Error("Market data unavailable");
      return chart;
    });
  } catch (error) {
    if (fallback) return readGeckoChart(normalized, chainId, fallback, range);
    throw error;
  }
}
