import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { RobinhoodCoinMarket } from "@/lib/robinhood-presentation";

vi.mock("server-only", () => ({}));

it("keeps a verified low valuation through a restart until newer circulating supply evidence clears it", async () => {
  const directory = mkdtempSync(join(tmpdir(), "explore-visibility-"));
  vi.stubEnv("PROGRAMMABLE_EXPLORE_VISIBILITY_DB", join(directory, "visibility.sqlite"));
  try {
    const address = `0x${"11".repeat(20)}`, poolId = `0x${"aa".repeat(32)}`;
    const identity = { chainId: 4663, tokenAddress: address, poolId } as const;
    const key = `4663:${address}`;
    const start = Date.now() - 10_000;
    const quote = (cap: number | null, fdv: number, time: number) => new Map([[key, {
      poolId, marketCapUsd: cap, fdvUsd: fdv, observedAt: new Date(time).toISOString(),
      priceUsd: 1, liquidityUsd: null, volume24hUsd: null, change24hPercent: null, sourceUrl: "https://www.geckoterminal.com/",
    } satisfies RobinhoodCoinMarket]]);
    const first = await import("@/lib/server/explore-market-visibility");
    expect(first.readBelowExploreFloor([identity], quote(null, 39_999, start))).toEqual(new Set([key]));
    vi.resetModules();
    const next = await import("@/lib/server/explore-market-visibility");
    expect(next.readBelowExploreFloor([identity], new Map())).toEqual(new Set([key]));
    expect(next.readBelowExploreFloor([identity], quote(null, 50_000, start + 1))).toEqual(new Set([key]));
    expect(next.readBelowExploreFloor([{ ...identity, chainId: 1 }, { ...identity, poolId: `0x${"bb".repeat(32)}` }], new Map())).toEqual(new Set());
    expect(next.readBelowExploreFloor([identity], quote(40_000, 55_000, start + 3))).toEqual(new Set());
    expect(next.readBelowExploreFloor([identity], quote(35_000, 37_000, start + 2))).toEqual(new Set());
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
    rmSync(directory, { recursive: true, force: true });
  }
});
