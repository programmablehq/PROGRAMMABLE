import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
const address = "0x" + "ab".repeat(20), quote = "0x" + "00".repeat(20), pool = "0x" + "cd".repeat(32);
const identity = { tokenAddress: address, poolId: pool };
const relationship = (a: string) => ({ data: { type: "token", id: "robinhood_" + a } });
const row = { type: "pool", id: "robinhood_" + pool,
  attributes: { address: pool, base_token_price_usd: "2", quote_token_price_usd: "1000", reserve_in_usd: "200", fdv_usd: "400", market_cap_usd: null },
  relationships: { base_token: relationship(address), quote_token: relationship(quote) } };
beforeEach(() => { vi.resetModules(); vi.stubEnv("PROGRAMMABLE_GECKOTERMINAL_FALLBACK", "true"); vi.stubEnv("CODEX_API_KEY", ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("reuses an exact pool observation and attributes valuations to the traded side", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [row] }));
  vi.stubGlobal("fetch", fetcher);
  const { readCodexMarkets } = await import("@/lib/server/codex-market");
  const first = await readCodexMarkets([identity]);
  expect(first.get(address)).toMatchObject({ source: "geckoterminal", poolId: pool, priceUsd: 2, fdvUsd: 400, marketCapUsd: null, liquidityUsd: 200 });
  const reversed = await readCodexMarkets([{ tokenAddress: quote, poolId: pool }]);
  expect(reversed.get(quote)).toMatchObject({ priceUsd: 1000, fdvUsd: null, marketCapUsd: null, change24hPercent: null });
  expect((await readCodexMarkets([{ ...identity, tokenAddress: "0x" + "ef".repeat(20) }])).size).toBe(0);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("rejects a source response with the same pool address on a different network", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [{ ...row, id: "base_" + pool }] })));
  const { readCodexMarkets } = await import("@/lib/server/codex-market");
  expect((await readCodexMarkets([identity])).size).toBe(0);
});

it("uses the authenticated catalog pool and shows only observed closes in the selected interval", async () => {
  const time = Math.floor(Date.now() / 1000) - 120;
  const candles = [[time, 2, 2, 2, 2, 1], [time - 90_000, 1, 1, 1, 1, 1]];
  const body = { data: { attributes: { ohlcv_list: candles } }, meta: { base: { address }, quote: { address: quote } } };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(body));
  vi.stubGlobal("fetch", fetcher);
  const { readCodexChart } = await import("@/lib/server/codex-market");
  const chart = await readCodexChart(address, 4663, "1D", pool);
  expect(chart).toMatchObject({ source: "geckoterminal", points: [{ time: time * 1000, price: 2 }] });
  expect(String(fetcher.mock.calls[0][0])).toContain("/networks/robinhood/pools/" + pool + "/ohlcv/minute?");
  expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.has("before_timestamp")).toBe(false);
  const { acceptsCodexChart } = await import("@/lib/market/codex-chart-cache");
  expect(acceptsCodexChart(chart, address, 4663, "1D")).toBe(true);
});

it("can show a verified quiet day during backoff while still requiring historical candles for a week", async () => {
  const attributes = { ...row.attributes, transactions: { h24: { buys: 0, sells: 0 } }, volume_usd: { h24: "0.0" } };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ ...row, attributes }] }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", fetcher);
  const { readCodexMarkets, readCodexChart } = await import("@/lib/server/codex-market");
  const markets = await readCodexMarkets([identity]);
  await expect(readCodexChart(address, 4663, "1W", pool)).rejects.toThrow();
  expect(await readCodexChart(address, 4663, "1D", pool)).toMatchObject({ points: [], observedAt: markets.get(address)?.observedAt });
  await expect(readCodexChart("0x" + "ef".repeat(20), 4663, "1D", pool)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("requires actual trade counts before using zero volume as empty history", async () => {
  const attributes = { ...row.attributes, volume_usd: { h24: "0" } };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ ...row, attributes }] }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", fetcher);
  const { readCodexMarkets, readCodexChart } = await import("@/lib/server/codex-market");
  await readCodexMarkets([identity]);
  await expect(readCodexChart(address, 4663, "1D", pool)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("honors a shared upstream rate limit across coins and chart reads", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
  vi.stubGlobal("fetch", fetcher);
  const { readCodexMarkets, readCodexChart } = await import("@/lib/server/codex-market");
  expect((await readCodexMarkets([identity])).size).toBe(0);
  await expect(readCodexChart(address, 4663, "1D", pool)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
