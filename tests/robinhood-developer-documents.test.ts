import { afterEach, expect, it, vi } from "vitest";
import { readRouterDeveloperDocument } from "@/lib/server/robinhood-index/developer-documents";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("reads the published Router files during suspension and returns to the live host after a minute", async () => {
  vi.useFakeTimers();
  const host = "https://developers.programmable.family";
  const source = "https://raw.githubusercontent.com/programmablehq/Developers/bbbb4738e6158a5806a8858a3f6c0bd8d6401053/";
  const requested: string[] = [];
  let suspended = true;
  vi.stubGlobal("fetch", async (url: string | URL) => {
    requested.push(String(url));
    if (String(url).startsWith(host) && suspended) return new Response(null, { status: 402 });
    return new Response(String(url));
  });
  const read = (path: string) => readRouterDeveloperDocument(new URL(path, host), { signal: new AbortController().signal });
  expect(await (await read("/.well-known/programmable.json")).text()).toBe(source + "public/.well-known/programmable.json");
  expect(await (await read("/api/v2/manifests/4663")).text()).toBe(source + "deployments/robinhood-v2.json");
  expect((await read("/api/v2/launches")).status).toBe(402);
  expect(requested.filter(url => url.startsWith(host))).toHaveLength(2);
  suspended = false;
  vi.advanceTimersByTime(60_000);
  expect(await (await read("/api/v2/manifests/4663")).text()).toBe(host + "/api/v2/manifests/4663");
});
