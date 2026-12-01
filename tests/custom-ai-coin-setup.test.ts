import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { applyCoinSetupPatch, coinBio, coinPresentationIssue, EMPTY_COIN_SETUP, parseCoinSetupPatch, setupQuoteAddress } from "../lib/custom-ai/coin-setup";
import { parseChatRequest, type ChatRequest, type Draft } from "../lib/custom-ai/types";
import { runCustomAI } from "../lib/custom-ai/service.server";

const address = "0x1111111111111111111111111111111111111111";
const request: ChatRequest = { id: "coin-setup-test-0001", intent: "chat", coin: EMPTY_COIN_SETUP,
  messages: [{ role: "user", content: "Call it Example, ticker EXM, on Robinhood with an ETH pair." }] };
const response = (value: object) => ({ text: JSON.stringify(value), inputTokens: 20, outputTokens: 20 });

const plan = (action: string, setupPatch: object = {}) => response({ reply: "Requested coin details.", action,
  intentRequirements: [{ id: "fees", text: "1% total fees", kind: "behavior", instruction: request.messages[0].content, open: null }],
  memory: "Keep the requested coin details.", requirements: ["1% total fees"], unresolved: [], setupPatch,
  feeChecks: [{ afterSeconds: 0, buy: true, totalFeeBps: 100 }, { afterSeconds: 0, buy: false, totalFeeBps: 100 }] });

describe("Chat-driven coin details", () => {
  it("keeps owned public metadata across saves and network changes without inventing defaults", () => {
    const metadata = { description: "This coin follows the agreed volume rule.\nOnly that rule.", website: "https://example.com/", x: "https://x.com/example_coin" };
    const current = applyCoinSetupPatch(EMPTY_COIN_SETUP, parseCoinSetupPatch(metadata));
    expect(parseChatRequest({ ...request, coin: current }).coin).toEqual(current);
    expect(applyCoinSetupPatch(current, { chainId: 999 })).toMatchObject(metadata);
    for (const field of ["description", "website", "x"] as const) expect(coinPresentationIssue(current, field)).toBe("");
    expect(parseCoinSetupPatch({ website: "https://exa", x: "" })).toEqual({ website: "https://exa", x: "" });
    expect(parseCoinSetupPatch({})).not.toHaveProperty("website");
    for (const value of [{ description: "é".repeat(2049) }, { website: "https://example.com/\nsecret" }, { x: "x".repeat(2049) }])
      expect(() => parseCoinSetupPatch(value)).toThrow();
    expect(coinPresentationIssue({ ...current, website: "http://localhost/" }, "website")).not.toBe("");
    expect(coinPresentationIssue({ ...current, x: "https://x.com/example/status/123" }, "x")).not.toBe("");
  });
  it("accepts supplied public links without regenerating code, and rejects model-invented links", async () => {
    const metadata = { description: "This coin follows the agreed volume rule.", website: "https://example.com/", x: "https://x.com/example_coin" };
    const compile = vi.fn(), call = vi.fn(async () => plan("answer", metadata));
    await expect(runCustomAI(request, undefined, { call, compile })).rejects.toMatchObject({ code: "settings" });
    const result = await runCustomAI({ ...request, messages: [{ role: "user", content: `Use ${metadata.website} and ${metadata.x}. Write this description: ${metadata.description}` }] }, undefined, { call, compile });
    expect(result.setupPatch).toEqual(metadata); expect(compile).not.toHaveBeenCalled();
  });
  it("applies only the named fields and retains the rest", () => {
    expect(applyCoinSetupPatch(EMPTY_COIN_SETUP, { name: "Example", symbol: "EXM" })).toEqual({ ...EMPTY_COIN_SETUP, name: "Example", symbol: "EXM" });
  });
  it("drops an old custom pair and amount when the network changes", () => {
    const previous = { ...EMPTY_COIN_SETUP, pairToken: address, initialBuy: "300" };
    expect(applyCoinSetupPatch(previous, { chainId: 4663 })).toEqual({ ...EMPTY_COIN_SETUP, chainId: 4663 });
    expect(applyCoinSetupPatch(previous, { chainId: 4663, pairToken: address, initialBuy: "20" })).toEqual({ ...previous, chainId: 4663, initialBuy: "20" });
  });
  it("resolves ETH separately for each chain and clears incompatible amount units", () => {
    expect(setupQuoteAddress(EMPTY_COIN_SETUP)).not.toBe(setupQuoteAddress({ ...EMPTY_COIN_SETUP, chainId: 4663 }));
    expect(applyCoinSetupPatch(EMPTY_COIN_SETUP, { pairToken: address }).initialBuy).toBe("");
    expect(parseCoinSetupPatch({ pairToken: "WETH" })).toEqual({ pairToken: "ETH" });
  });
  it("keeps general source settings separate from the fixed fee core",()=>{
    const base=applyCoinSetupPatch(EMPTY_COIN_SETUP,{chainId:8453});expect(base.pairToken).toBe("ETH");
    const hype=applyCoinSetupPatch({...base,initialBuy:"300"},{chainId:999});expect(hype).toMatchObject({chainId:999,pairToken:"HYPE",initialBuy:""});
    expect(applyCoinSetupPatch(hype,{chainId:1})).toMatchObject({chainId:1,pairToken:"ETH",initialBuy:""});
    expect(parseCoinSetupPatch({chainId:999,pairToken:"WHYPE",initialBuy:"0.1"})).toEqual({chainId:999,pairToken:"HYPE",initialBuy:"0.1"});
    const elysium = applyCoinSetupPatch(EMPTY_COIN_SETUP, parseCoinSetupPatch({ chainId: 99901 }));
    expect(parseChatRequest({ ...request, coin: elysium }).coin).toMatchObject({ chainId: 99901, pairToken: "HYPE" });
    for(const setup of [base,hype,elysium])expect(()=>setupQuoteAddress(setup)).toThrow("fixed fee core");
    expect(()=>applyCoinSetupPatch(EMPTY_COIN_SETUP,{pairToken:"HYPE"})).toThrow();
    expect(()=>applyCoinSetupPatch(hype,{pairToken:"ETH"})).toThrow();
  });
  it("rejects unsupported chains, malformed addresses and non-decimal amounts", () => {
    expect(() => parseCoinSetupPatch({ chainId: 56 })).toThrow(/Elysium/);
    for (const patch of [{ pairToken: "USDC" }, { pairToken: "0x0" }, { initialBuy: "1e5" }, { name: "x".repeat(49) }]) {
      expect(() => parseCoinSetupPatch(patch)).toThrow();
    }
    expect(parseCoinSetupPatch({ name: null, initialBuy: "0.009" })).toEqual({ initialBuy: "0.009" });
  });
  it("includes bounded current form values in chat without allowing an injected context", () => {
    expect(parseChatRequest(request).coin).toEqual(EMPTY_COIN_SETUP);
    expect(parseChatRequest({...request,coin:{chainId:8453}}).coin?.chainId).toBe(8453);
    expect(parseChatRequest({...request,coin:{chainId:999,pairToken:"HYPE",initialBuy:"0.1"}}).coin?.pairToken).toBe("HYPE");
    expect(() => parseChatRequest({ ...request, coin: { chainId: 56 } })).toThrow();
  });
  it("changes settings without compiling a new hook", async () => {
    const compile = vi.fn();
    const call = vi.fn(async () => plan("answer", { name: "Example", symbol: "EXM", chainId: 4663, pairToken: "ETH", initialBuy: null }));
    const result = await runCustomAI(request, undefined, { call, compile });
    expect(result.setupPatch).toEqual({ name: "Example", symbol: "EXM", chainId: 4663, pairToken: "ETH" });
    expect(result.draft).toBeUndefined();
    expect(compile).not.toHaveBeenCalled();
    expect(call.mock.calls).toHaveLength(1);
  });
  it("rejects a model-invented payment address and accepts one actually supplied", async () => {
    const call = async () => plan("answer", { pairToken: address });
    await expect(runCustomAI(request, undefined, { call, compile: vi.fn() })).rejects.toThrow("pair address");
    const result = await runCustomAI({ ...request, messages: [{ role: "user", content: `Use the pair token ${address}.` }] }, undefined, { call, compile: vi.fn() });
    expect(result.setupPatch?.pairToken).toBe(address);
  });
  it("binds the bio to the successful source and derives its name from the current form", async () => {
    const draft: Draft = { source: "example", sourceHash: "exact-source", compiled: true, diagnostics: [],
      validation: { version: "self-contained-fee-v1", status: "passed", artifactHash: "exact-artifact", cases: 1, samples: [], deployments: [], expectationCases: 8 } };
    const result = await runCustomAI(request, undefined, {
      call: vi.fn().mockResolvedValueOnce(plan("build")).mockResolvedValue(response({ reply: "Done.", source: "example", hookSummary: "charges 3% on buys and sells for 24 hours, then 1%", setupPatch: {} })),
      compile: async () => draft,
    });
    expect(result.draft?.sourceHash).toBe("exact-source");
    expect(coinBio("Renamed", result.draft?.hookSummary)).toBe("Renamed is a coin with a hook that charges 3% on buys and sells for 24 hours, then 1%.");
  });
  it("never attaches a new claimed bio to a failed build", async () => {
    const result = await runCustomAI(request, undefined, {
      call: vi.fn().mockResolvedValueOnce(plan("build")).mockResolvedValue(response({ reply: "Done.", source: "invalid", hookSummary: "pays everyone", setupPatch: {} })),
      compile: async () => ({ source: "invalid", sourceHash: "failed", compiled: false, diagnostics: ["invalid"] }),
    });
    expect(result.draft?.hookSummary).toBeUndefined();
  });
  it("preserves the requested coin details across compiler repairs", async () => {
    const call = vi.fn().mockResolvedValueOnce(plan("build", { name: "Example", symbol: "EXM", chainId: 4663 }))
      .mockResolvedValueOnce(response({ reply: "Draft.", source: "first",
      setupPatch: { name: "Example", symbol: "EXM", chainId: 4663 } }))
      .mockResolvedValueOnce(response({ reply: "Done.", source: "repaired", hookSummary: "charges 1% on swaps", setupPatch: { name: null, initialBuy: "500" } }));
    const compile = vi.fn().mockResolvedValueOnce({ source: "first", sourceHash: "first", compiled: false, diagnostics: ["repair"] })
      .mockResolvedValueOnce({ source: "repaired", sourceHash: "repaired", compiled: true, diagnostics: [], validation: { status: "passed", artifactHash: "repaired-artifact", expectationCases: 8 } });
    const result = await runCustomAI(request, undefined, { call, compile });
    expect(result.setupPatch).toEqual({ name: "Example", symbol: "EXM", chainId: 4663 });
    expect(result.draft?.sourceHash).toBe("repaired");
  });
});
