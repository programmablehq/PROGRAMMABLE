import { beforeEach, describe, expect, it, vi } from "vitest";
const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/unified-explore", () => ({ readUnifiedLaunches: read }));
import { GET } from "@/app/api/explore/launches/route";
beforeEach(() => read.mockReset().mockResolvedValue({ scope: "all", status: "ready", updatedAt: new Date().toISOString(), items: [], presentations: [], page: {} }));

describe("Unified Explore HTTP contract", () => {
  it("defaults to global highest market cap and ten slots", async () => {
    const response = await GET(new Request("https://website.invalid/api/explore/launches"));
    expect(response.status).toBe(200);
    expect(read).toHaveBeenCalledExactlyOnceWith(1, "", { sort: "highest", mode: "all", publicDiscovery: true }, 10);
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60, stale-while-revalidate=120");
  });
  it.each(["chain=invalid", "page=0", "sort=highest&sort=newest", "pageSize=500", "mode=classic", "matchesOnly=yes", "matchesOnly=true&matchesOnly=false"])
    ("does not accept a chain filter or ambiguous request: %s", async query => {
      expect((await GET(new Request(`https://website.invalid/api/explore/launches?${query}`))).status).toBe(400);
      expect(read).not.toHaveBeenCalled();
    });
  it("accepts match-only searches without the presentation pin", async () => {
    const response = await GET(new Request("https://website.invalid/api/explore/launches?q=HEIST&chain=4663&matchesOnly=true"));
    expect(response.status).toBe(200);
    expect(read).toHaveBeenCalledExactlyOnceWith(1, "HEIST", { chain: 4663, sort: "highest", mode: "all", matchesOnly: true, publicDiscovery: true }, 10);
  });
  it.each([1, 4663, 8453])("accepts a global chain filter for %s", async chain => {
    const response = await GET(new Request(`https://website.invalid/api/explore/launches?chain=${chain}`));
    expect(response.status).toBe(200);
    expect(read).toHaveBeenCalledExactlyOnceWith(1, "", { sort: "highest", mode: "all", chain, publicDiscovery: true }, 10);
  });
  it.each(["stale", "partial", "syncing", "unavailable"])("does not cache %s as a complete catalog", async status => {
    read.mockResolvedValue({ status, items: [] });
    const response = await GET(new Request("https://website.invalid/api/explore/launches"));
    expect(response.status).toBe(status === "unavailable" ? 503 : 200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it.each(["stale", "partial", "syncing"])("briefly shares useful %s rows without claiming completeness", async status => {
    read.mockResolvedValue({ status, items: [{ tokenAddress: "0x" + "11".repeat(20) }] });
    const response = await GET(new Request("https://website.invalid/api/explore/launches?chain=1"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=10, stale-while-revalidate=10");
    expect(response.headers.get("x-programmable-indexing-status")).toBe(status);
    expect((await response.json()).status).toBe(status);
  });
});
