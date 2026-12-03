import { readElysiumToken } from "@/lib/server/elysium-explore";
import { readHyperEvmToken } from "@/lib/server/hyperevm-explore";
import { readBaseToken } from "@/lib/server/base-explore";
import { NextResponse } from "next/server";
import { CODEX_CHART_RANGES, marketAddress, type CodexChartRange } from "@/lib/market/codex";
import { readCodexChart, readCodexMarkets } from "@/lib/server/codex-market";
import { observedPoolChart } from "@/lib/server/pool-price-chart";
import type { RobinhoodCoinMarket } from "@/lib/robinhood-presentation";
import { readEthereumExploreCatalog } from "@/lib/server/ethereum-explore";
import { readRobinhoodToken } from "@/lib/server/robinhood-index/read";

export const runtime = "nodejs";
const evmTokenReaders = { 8453: readBaseToken, 999: readHyperEvmToken, 99901: readElysiumToken } as const;
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const address = query.get("token")?.toLowerCase() ?? "";
  const chainId = Number(query.get("chain") ?? "4663");
  const range = query.get("range") ?? "1D";
  if (!marketAddress.test(address) || ![1, 4663, 8453, 999, 99901].includes(chainId) || !Object.hasOwn(CODEX_CHART_RANGES, range)
    || [...query.keys()].some(key => !["token", "chain", "range"].includes(key) || query.getAll(key).length !== 1)) return NextResponse.json({ error: "Invalid chart request" }, { status: 400 });
  try {
    let poolId: string | null | undefined;
    let poolMarket: RobinhoodCoinMarket | null = null;
    if (chainId === 8453 || chainId === 999 || chainId === 99901) {
      const { token, presentation } = await evmTokenReaders[chainId](address);
      if (!token) return NextResponse.json({ error: "Launch not found" }, { status: 404 });
      poolId = token.poolId;
      if (presentation?.chainId === chainId && presentation.tokenAddress.toLowerCase() === address) poolMarket = presentation.market;
    }
    if (chainId === 4663) {
      const record = await readRobinhoodToken(address);
      if (!record.token && record.status === "unavailable") throw new Error("Launch index unavailable");
      if (!record.token) return NextResponse.json({ error: "Launch not found" }, { status: 404 });
      poolId = record.token.poolId;
    }
    if (chainId === 1) {
      const catalog = await readEthereumExploreCatalog();
      const token = catalog.entries.find(entry => entry.tokenAddress.toLowerCase() === address);
      if (!token) {
        if (catalog.status === "unavailable" || catalog.status === "partial") throw new Error("Launch index unavailable");
        return NextResponse.json({ error: "Launch not found" }, { status: 404 });
      }
      poolId = token.poolId;
    }
    const chart = await readCodexChart(address, chainId, range as CodexChartRange, poolId).catch(async error => {
      if (!poolId) throw error;
      if (chainId === 1 || chainId === 4663) {
        const markets = await readCodexMarkets([{ tokenAddress: address, poolId }], chainId);
        poolMarket = markets.get(address) ?? null;
      }
      const observed = observedPoolChart(address, chainId, poolId, range as CodexChartRange, poolMarket);
      if (!observed) throw error;
      return observed;
    });
    const refreshSeconds = chart.points.length ? CODEX_CHART_RANGES[range as CodexChartRange].refreshMs / 1_000 : 120;
    return NextResponse.json(chart, { headers: { "Cache-Control": `public, max-age=${Math.min(15, refreshSeconds)}, s-maxage=${refreshSeconds}, stale-while-revalidate=30` } });
  } catch { return NextResponse.json({ error: "Price history is temporarily unavailable" }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "15" } }); }
}
