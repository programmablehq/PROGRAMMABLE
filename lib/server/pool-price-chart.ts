import "server-only";
import { CODEX_CHART_RANGES, marketAddress, marketPool, type CodexChart, type CodexChartRange, type CodexPricePoint } from "@/lib/market/codex";
import { ROBINHOOD_MARKET_MAX_AGE_MS, type RobinhoodCoinMarket } from "@/lib/robinhood-presentation";

const samplesByPool = new Map<string, CodexPricePoint[]>();

/** Record only prices already read for this verified pool. No background RPC or synthetic candles. */
export function observedPoolChart(tokenAddress: string, chainId: number, poolId: string, range: CodexChartRange,
  market: RobinhoodCoinMarket | null | undefined, now = Date.now()): CodexChart | null {
  if (!marketAddress.test(tokenAddress) || !marketPool.test(poolId) || market?.poolId.toLowerCase() !== poolId.toLowerCase()
    || (market.source !== "geckoterminal" && market.source !== "uniswap-v4")
    || market.priceUsd === null || !Number.isFinite(market.priceUsd) || market.priceUsd <= 0) return null;
  const time = Date.parse(market.observedAt);
  if (!Number.isFinite(time) || time > now || now - time > ROBINHOOD_MARKET_MAX_AGE_MS) return null;
  const address = tokenAddress.toLowerCase(), key = [chainId, address, poolId.toLowerCase(), market.source].join(":");
  const samples = samplesByPool.get(key) ?? [];
  const last = samples.at(-1);
  if (!last || time > last.time) {
    if (last && Math.floor(time / 60_000) === Math.floor(last.time / 60_000)) samples.pop();
    samples.push({ time, price: market.priceUsd });
    if (samples.length > 256) samples.shift();
    samplesByPool.delete(key);
    samplesByPool.set(key, samples);
    if (samplesByPool.size > 128) samplesByPool.delete(samplesByPool.keys().next().value!);
  }
  const points = samples.filter(point => point.time <= now && point.time >= now - CODEX_CHART_RANGES[range].seconds * 1000);
  if (!points.length) return null;
  return { tokenAddress: address, chainId, range, source: market.source, kind: "pool-observations",
    observedAt: new Date(points.at(-1)!.time).toISOString(), points };
}
