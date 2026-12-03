import "server-only";
import { CODEX_CHART_RANGES, marketAddress, marketNumber, marketObject, marketPool, type CodexChart, type CodexChartRange } from "@/lib/market/codex";
import type { RobinhoodCoinMarket } from "@/lib/robinhood-presentation";
import { readBoundedUtf8BodyV1 } from "./custom-launch/bounded-utf8-body-v1";

type Identity = { tokenAddress: string; poolId: string };
type Pool = { base: string; quote: string; attributes: Record<string, unknown>; observedAt: string };
const networks: Readonly<Record<number, string>> = { 1: "eth", 4663: "robinhood", 8453: "base", 999: "hyperevm" };
const api = "https://api.geckoterminal.com/api/v2/networks/";
const minute = 60_000;
const requestStarts: number[] = [];
let retryAt = 0;
const observations = new Map<string, { pool?: Pool; until: number }>();
const charts = new Map<string, CodexChart>();
const pending = new Map<string, Promise<unknown>>();

export function geckoMarketEnabled(chainId: number) {
  return process.env.PROGRAMMABLE_GECKOTERMINAL_FALLBACK === "true" && Object.hasOwn(networks, chainId);
}

function remember<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

async function join<T>(key: string, load: () => Promise<T>): Promise<T> {
  const existing = pending.get(key);
  if (existing) return existing as Promise<T>;
  const request = load();
  pending.set(key, request);
  try { return await request; }
  finally { pending.delete(key); }
}

async function data(path: string, bulk: boolean) {
  const now = Date.now();
  while (requestStarts.length && requestStarts[0] <= now - minute) requestStarts.shift();
  // The public endpoint shares a small rate limit across all chains. Reserve
  // two reads for an individual coin or its chart during a cold catalog load.
  if (now < retryAt || requestStarts.length >= (bulk ? 6 : 8)) throw new Error("Market provider busy");
  requestStarts.push(now);
  const signal = AbortSignal.timeout(6_000);
  const response = await fetch(api + path, { cache: "no-store", redirect: "error", signal });
  if (!response.ok) {
    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After"));
      retryAt = now + Math.max(60, Number.isFinite(seconds) ? Math.min(seconds, 3600) : 60) * 1000;
    }
    await response.body?.cancel();
    throw new Error("Market data unavailable");
  }
  const body: unknown = JSON.parse(await readBoundedUtf8BodyV1(response, 384_000, { signal }));
  if (!marketObject(body)) throw new Error("Invalid market data");
  return body;
}

function tokenRelationship(value: unknown, network: string) {
  if (!marketObject(value) || !marketObject(value.data) || value.data.type !== "token" || typeof value.data.id !== "string") return;
  const prefix = network + "_";
  const id = value.data.id.toLowerCase();
  if (id.startsWith(prefix) && marketAddress.test(id.slice(prefix.length))) return id.slice(prefix.length);
}

async function loadPools(network: string, ids: string[]) {
  const body = await data(network + "/pools/multi/" + ids.join(","), ids.length > 1);
  if (!Array.isArray(body.data) || body.data.length > ids.length) throw new Error("Invalid pool list");
  const observedAt = new Date().toISOString();
  const found = new Map<string, Pool>();
  for (const row of body.data) {
    if (!marketObject(row) || row.type !== "pool" || !marketObject(row.attributes) || !marketObject(row.relationships)) continue;
    const id = typeof row.attributes.address === "string" ? row.attributes.address.toLowerCase() : "";
    if (!ids.includes(id) || row.id !== network + "_" + id || found.has(id)) throw new Error("Pool identity mismatch");
    const base = tokenRelationship(row.relationships.base_token, network);
    const quote = tokenRelationship(row.relationships.quote_token, network);
    if (!base || !quote || base === quote) throw new Error("Invalid pool tokens");
    found.set(id, { base, quote, attributes: row.attributes, observedAt });
  }
  const until = Date.parse(observedAt) + 15 * minute;
  for (const id of ids) remember(observations, network + ":" + id, { pool: found.get(id), until }, 4096);
}

export async function readGeckoMarkets(tokens: readonly Identity[], chainId: number) {
  const result = new Map<string, RobinhoodCoinMarket>();
  if (!geckoMarketEnabled(chainId)) return result;
  const network = networks[chainId];
  const ids = [...new Set(tokens.map(t => t.poolId.toLowerCase()))].sort();
  if (ids.some(id => !marketPool.test(id))) throw new Error("Invalid pool identity");
  const missing = ids.filter(id => (observations.get(network + ":" + id)?.until ?? 0) <= Date.now());
  // Never traverse an entire cold chain to populate optional market columns.
  for (let start = 0; start < Math.min(missing.length, 60); start += 30) {
    const batch = missing.slice(start, start + 30);
    try { await join(network + ":" + batch.join(","), () => loadPools(network, batch)); }
    catch { break; }
  }
  for (const token of tokens) {
    const id = token.poolId.toLowerCase(), address = token.tokenAddress.toLowerCase();
    const saved = observations.get(network + ":" + id);
    if (!saved?.pool || saved.until <= Date.now()) continue;
    const { base, quote, attributes: a, observedAt } = saved.pool;
    const isBase = address === base;
    if (!isBase && address !== quote) continue;
    const priceUsd = marketNumber(isBase ? a.base_token_price_usd : a.quote_token_price_usd);
    if (priceUsd === null || priceUsd <= 0) continue;
    const marketCapUsd = isBase ? marketNumber(a.market_cap_usd) : null;
    result.set(address, {
      source: "geckoterminal", poolId: id, priceUsd, marketCapUsd,
      fdvUsd: isBase ? marketNumber(a.fdv_usd) : null, valuationKind: marketCapUsd === null ? "fdv" : "market-cap",
      liquidityUsd: marketNumber(a.reserve_in_usd), volume24hUsd: marketObject(a.volume_usd) ? marketNumber(a.volume_usd.h24) : null,
      change24hPercent: isBase && marketObject(a.price_change_percentage) ? marketNumber(a.price_change_percentage.h24, true) : null,
      quoteAsset: { address: isBase ? quote : base, symbol: null }, observedAt,
      sourceUrl: "https://www.geckoterminal.com/" + network + "/pools/" + id,
    });
  }
  return result;
}

export async function readGeckoChart(token: string, chainId: number, poolId: string, range: CodexChartRange): Promise<CodexChart> {
  if (!geckoMarketEnabled(chainId) || !marketPool.test(poolId) || !marketAddress.test(token)) throw new Error("Unknown market");
  const network = networks[chainId], pool = poolId.toLowerCase(), address = token.toLowerCase();
  const key = [network, pool, address, range].join(":");
  const old = charts.get(key);
  const config = CODEX_CHART_RANGES[range];
  if (old && Date.now() - Date.parse(old.observedAt) < (old.points.length ? Math.max(minute, config.refreshMs) : 2 * minute)) return old;
  // Recent market observations include the same pool's rolling 24-hour trade counts.
  // Keep their original timestamp when they already establish an empty interval.
  const savedPool = observations.get(network + ":" + pool)?.pool;
  if (savedPool && config.seconds <= 86_400 && (address === savedPool.base || address === savedPool.quote)) {
    const age = Date.now() - Date.parse(savedPool.observedAt);
    const { transactions, volume_usd } = savedPool.attributes;
    const day = marketObject(transactions) ? transactions.h24 : null;
    if (age >= 0 && age < 2 * minute && marketObject(day) && day.buys === 0 && day.sells === 0
      && marketObject(volume_usd) && marketNumber(volume_usd.h24) === 0) {
      return { tokenAddress: address, chainId, range, source: "geckoterminal", points: [], observedAt: savedPool.observedAt };
    }
  }
  return join(key, async () => {
    const to = Math.floor(Date.now() / 1000), from = to - config.seconds;
    const hourly = config.candleSeconds >= 3600;
    const query = new URLSearchParams({ aggregate: String(config.candleSeconds / (hourly ? 3600 : 60)),
      limit: String(Math.ceil(config.seconds / config.candleSeconds) + 1), token: address, currency: "usd" });
    const body = await data(network + "/pools/" + pool + "/ohlcv/" + (hourly ? "hour" : "minute") + "?" + query, false);
    if (!marketObject(body.meta) || ![body.meta.base, body.meta.quote].some(side =>
      marketObject(side) && typeof side.address === "string" && side.address.toLowerCase() === address)
      || !marketObject(body.data) || !marketObject(body.data.attributes)) throw new Error("Price history identity mismatch");
    const candles = body.data.attributes.ohlcv_list;
    if (!Array.isArray(candles) || candles.length > Math.ceil(config.seconds / config.candleSeconds) + 1) throw new Error("Invalid price history");
    const points: CodexChart["points"] = [];
    let previous = -1;
    for (const candle of [...candles].reverse()) {
      if (!Array.isArray(candle) || candle.length !== 6) throw new Error("Invalid candle");
      const [time, , , , price] = candle;
      if (!Number.isSafeInteger(time) || time <= previous || time > to || typeof price !== "number" || !Number.isFinite(price) || price <= 0) throw new Error("Invalid candle");
      previous = time;
      if (time >= from - config.candleSeconds) points.push({ time: time * 1000, price });
    }
    const chart: CodexChart = { tokenAddress: address, chainId, range, source: "geckoterminal", points, observedAt: new Date().toISOString() };
    remember(charts, key, chart, 512);
    return chart;
  });
}
