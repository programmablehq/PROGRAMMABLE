import { describe, expect, it, vi } from "vitest";
import { createHash, createHmac } from "node:crypto";
vi.mock("server-only", () => ({}));
import { createManualReviewStartBridgeV1 } from "../lib/server/custom-launch/manual-review-start-v1";
import { createManualReviewFeedbackBridgeV4 } from "../lib/server/custom-launch/manual-review-feedback-v4";
import { WalletPrincipalAuthenticationErrorV1 } from "../lib/server/creator-article/wallet-principal.server";
import { WEBSITE_ADMIN_WALLET } from "../lib/admin-access";
import { createManualReviewBridgeV1 } from "../lib/server/custom-launch/manual-review-bridge-v1";
import { reviewHttpErrorForResponse } from "../lib/custom-launch-review-decision";
import { customLaunchReviewNeedsStart, customLaunchReviewOverdue, customLaunchReviewAllowsSigning, customLaunchReviewDescription, customLaunchReviewLabel, type CustomLaunchReview } from "../lib/custom-launch-review";

const review: CustomLaunchReview = { schemaVersion: "programmable.custom-launch-manual-review.v1", reviewId: "10000000-0000-4000-8000-000000000001",
  subjectHash: `sha256:${"1".repeat(64)}`, chainId: "1", controller: WEBSITE_ADMIN_WALLET, state: "approved", revision: 2,
  submittedAt: "2026-10-08T00:00:00Z", approvedAt: "2026-10-08T04:00:00Z", expiresAt: "2026-10-08T05:00:00Z", reason: null };
function fixture(wallets: readonly `0x${string}`[] = [WEBSITE_ADMIN_WALLET]) {
  const fetchBackend = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ review }));
  const route = createManualReviewBridgeV1({ authenticator: { authenticate: async () => ({ privyUserId: "did:privy:admin", privySessionId: "session", wallets }) },
    backendBaseUrl: "https://api.programmable.market", websiteToken: "w".repeat(43), bffAssertionKeyV2: "b".repeat(43), fetchBackend });
  return { route, fetchBackend };
}
function request(body: unknown) { return new Request(`https://programmable.market/api/admin/custom-launch-reviews?walletAddress=${WEBSITE_ADMIN_WALLET}`, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: "https://programmable.market" }, body: JSON.stringify(body),
}); }
const decision = { reviewId: review.reviewId, subjectHash: review.subjectHash, revision: 1, decision: "approve", reason: "Reviewed" };

describe("launch review requests behind the website tunnel", () => {
  it.each([
    [`/api/admin/custom-launch-reviews?walletAddress=${WEBSITE_ADMIN_WALLET}`, createManualReviewBridgeV1, 403],
    ["/api/custom-launch-reviews/feedback", createManualReviewFeedbackBridgeV4, 400],
    ["/api/custom-launch-reviews/start", createManualReviewStartBridgeV1, 400],
  ] as const)("checks the public origin and wallet session on %s", async (path, createBridge, blockedStatus) => {
    const authenticate = vi.fn(async () => {
      throw new WalletPrincipalAuthenticationErrorV1(401, "session_required");
    });
    const fetchBackend = vi.fn<typeof fetch>();
    const route = createBridge({
      authenticator: { authenticate },
      backendBaseUrl: "https://api.programmable.market",
      websiteToken: "w".repeat(43),
      bffAssertionKeyV2: "b".repeat(43),
      fetchBackend,
    });
    const tunneledRequest = (origin: string) => new Request(`http://localhost:4134${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: "{}",
    });

    expect((await route(tunneledRequest("https://programmable.market"))).status).toBe(401);
    expect((await route(tunneledRequest("https://unrelated.example"))).status).toBe(blockedStatus);
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(fetchBackend).not.toHaveBeenCalled();
  });
});

describe("applicant review feedback", () => {
  it.each([
    [401, "session_required", "Sign in with the wallet that submitted this launch.", 'Bearer realm="Programmable"'],
    [401, "access_token_invalid", "Sign in again with the wallet that submitted this launch.", 'Bearer realm="Programmable", error="invalid_token"'],
    [403, "ethereum_wallet_required", "Connect the wallet that submitted this launch.", null],
    [503, "wallet_session_unavailable", "Could not verify your wallet session. Try again in a moment.", null],
  ] as const)("gives applicants the action for a %i %s wallet session", async (status, code, message, challenge) => {
    const fetchBackend = vi.fn<typeof fetch>();
    const route = createManualReviewFeedbackBridgeV4({
      authenticator: { authenticate: async () => { throw new WalletPrincipalAuthenticationErrorV1(status, code); } },
      backendBaseUrl: "https://api.programmable.market", websiteToken: "w".repeat(43), bffAssertionKeyV2: "b".repeat(43), fetchBackend,
    });
    const response = await route(new Request("https://programmable.market/api/custom-launch-reviews/feedback", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operation: "ownerRead", chainId: review.chainId, launchId: review.reviewId, walletAddress: review.controller }),
    }));
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: message });
    expect(response.headers.get("WWW-Authenticate")).toBe(challenge);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(fetchBackend).not.toHaveBeenCalled();
  });

  it.each(["8453", "999", "99901"] as const)("forwards owner reads and replies on chain %s", async chainId => {
    const saved = { ...review, chainId, state: "pending" as const, approvedAt: null, expiresAt: null };
    const fetchBackend = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ review: saved }));
    const route = createManualReviewFeedbackBridgeV4({
      authenticator: { authenticate: async () => ({ privyUserId: "did:privy:owner", privySessionId: "session", wallets: [WEBSITE_ADMIN_WALLET] }) },
      backendBaseUrl: "https://api.programmable.market", websiteToken: "w".repeat(43), bffAssertionKeyV2: "b".repeat(43), fetchBackend,
    });
    const target = { chainId, launchId: saved.reviewId };
    for (const payload of [{ ...target, operation: "ownerRead" }, { ...target, operation: "reply",
      revision: saved.revision, subjectHash: saved.subjectHash, message: "Updated my deployment notes.", links: [] }]) {
      const response = await route(new Request("https://programmable.market/api/custom-launch-reviews/feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, walletAddress: saved.controller }),
      }));
      expect(response.status).toBe(200);
      expect((await response.json()).review).toEqual(saved);
      const [url, init] = fetchBackend.mock.lastCall!;
      expect(String(url)).toBe("https://api.programmable.market/v1/wallet-admin/custom-launch-reviews/feedback");
      expect(JSON.parse(String(init?.body))).toEqual(payload);
      expect(new Headers(init?.headers).get("X-Programmable-Wallet-Address")?.toLowerCase()).toBe(saved.controller.toLowerCase());
    }
  });
});

describe("manual launch approval", () => {
  it("explains missing launch protection evidence after the protected approval response", async () => {
    const { route, fetchBackend } = fixture();
    fetchBackend.mockResolvedValueOnce(Response.json({
      error: { code: "REVIEW_LAUNCH_PROTECTION_REQUIRED", message: "Backend assessment details" },
    }, { status: 409 }));

    const response = await route(request(decision));
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body).toEqual({ error: { code: "REVIEW_LAUNCH_PROTECTION_REQUIRED" } });
    expect(reviewHttpErrorForResponse(response.status, body.error.code).message)
      .toBe("Save the launch protection report for this submission before approving.");
  });

  it("waits for a cold source review beyond 60 seconds and still bounds an unresponsive backend", async () => {
    vi.useFakeTimers();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(milliseconds => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("Review timed out", "TimeoutError")), milliseconds);
      return controller.signal;
    });
    try {
      const delayed = (milliseconds: number): typeof fetch => async (_url, init) => new Promise((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
        setTimeout(() => resolve(Response.json({ review })), milliseconds);
      });
      const route = (milliseconds: number) => createManualReviewBridgeV1({
        authenticator: { authenticate: async () => ({ privyUserId: "did:privy:admin", privySessionId: "session", wallets: [WEBSITE_ADMIN_WALLET] }) },
        backendBaseUrl: "https://api.programmable.market", websiteToken: "w".repeat(43), bffAssertionKeyV2: "b".repeat(43),
        fetchBackend: delayed(milliseconds),
      });
      const completed = route(125_000)(request(decision));
      await vi.advanceTimersByTimeAsync(125_000);
      expect((await completed).status).toBe(200);
      const stalled = route(200_000)(request(decision));
      await vi.advanceTimersByTimeAsync(150_000);
      expect((await stalled).status).toBe(503);
    } finally {
      timeout.mockRestore();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
  it("captures the approved server-side detail after responding, without changing approval or requiring applicant input", async () => {
    const detail = { ...review, request: { projectMetadata: { presentation: { description: "Public project" } } } };
    const fetchBackend = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ review })).mockResolvedValueOnce(Response.json({ review: detail }));
    const rememberPresentation = vi.fn(async () => undefined), work: Array<() => Promise<void>> = [];
    const route = createManualReviewBridgeV1({ authenticator: { authenticate: async () => ({ privyUserId: "did:privy:admin", privySessionId:"session", wallets:[WEBSITE_ADMIN_WALLET] }) },
      backendBaseUrl:"https://api.programmable.market",websiteToken:"w".repeat(43),bffAssertionKeyV2:"b".repeat(43),fetchBackend,
      rememberPresentation,defer: task => work.push(task) });
    expect((await route(request(decision))).status).toBe(200);
    expect(rememberPresentation).not.toHaveBeenCalled();
    await work[0]();
    expect(rememberPresentation).toHaveBeenCalledExactlyOnceWith(detail);
    expect(String(fetchBackend.mock.calls[1][0])).toContain(`reviewId=${review.reviewId}`);
    expect(new Headers(fetchBackend.mock.calls[1][1]?.headers).get("X-Programmable-Wallet-Address")?.toLowerCase()).toBe(WEBSITE_ADMIN_WALLET.toLowerCase());
  });
  it("never turns an optional presentation-cache failure into a failed approval", async () => {
    const work: Array<() => Promise<void>> = [];
    const route = createManualReviewBridgeV1({ authenticator: { authenticate: async () => ({ privyUserId:"did:privy:admin",privySessionId:"session",wallets:[WEBSITE_ADMIN_WALLET] }) },
      backendBaseUrl:"https://api.programmable.market",websiteToken:"w".repeat(43),bffAssertionKeyV2:"b".repeat(43),
      fetchBackend:vi.fn<typeof fetch>().mockResolvedValue(Response.json({review:{...review,request:{}}})),
      rememberPresentation:async()=>{throw new Error("storage unavailable");},defer:task=>work.push(task) });
    expect((await route(request(decision))).status).toBe(200);
    const warning=vi.spyOn(console,"warn").mockImplementation(()=>undefined);
    try { await expect(work[0]()).resolves.toBeUndefined(); } finally { warning.mockRestore(); }
  });
  it("shows a fresh server approval without enabling signing before its start time", () => {
    const now = Date.parse(review.approvedAt!) - 500;
    expect(customLaunchReviewLabel(review, now)).toBe("Approved");
    expect(customLaunchReviewAllowsSigning(review, now)).toBe(false);
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try { expect(customLaunchReviewDescription(review)).toMatch(/^Approved\. Launch by /); }
    finally { clock.mockRestore(); }
  });
  it("only enables signing inside the exact approval window", () => {
    expect(customLaunchReviewAllowsSigning(review, Date.parse(review.approvedAt!))).toBe(true);
    expect(customLaunchReviewAllowsSigning(review, Date.parse(review.expiresAt!))).toBe(false);
    expect(customLaunchReviewLabel(review, Date.parse(review.expiresAt!))).toBe("Approval expired");
    expect(customLaunchReviewAllowsSigning({ ...review, state: "pending" }, Date.parse(review.approvedAt!))).toBe(false);
  });
  it("requires the selected admin wallet to be linked to the authenticated account", async () => {
    const f = fixture(["0x2222222222222222222222222222222222222222"]);
    expect((await f.route(request(decision))).status).toBe(403); expect(f.fetchBackend).not.toHaveBeenCalled();
  });
  it("forwards only the exact decision and binds the verified reviewer server-side", async () => {
    const f = fixture(); expect((await f.route(request(decision))).status).toBe(200);
    const [url, init] = f.fetchBackend.mock.calls[0]!;
    expect(String(url)).toBe("https://api.programmable.market/v1/admin/custom-launch-reviews");
    expect(JSON.parse(String(init!.body))).toEqual(decision);
    const headers = new Headers(init!.headers);
    expect(headers.get("X-Programmable-Privy-User-Id")).toBe("did:privy:admin");
    expect(headers.get("X-Programmable-Wallet-Address")?.toLowerCase()).toBe(WEBSITE_ADMIN_WALLET.toLowerCase());
    expect((await f.route(request({ ...decision, reviewer: { privyUserId: "forged" } }))).status).toBe(400);
    expect(f.fetchBackend).toHaveBeenCalledTimes(1);
  });
});


describe("24-hour review and launch windows", () => {
  const approved = { ...review, expiresAt: "2026-10-09T04:00:00Z", launchRequestedAt: null, launchDeadline: null };
  it("waits for owner start and caps signing at the approval deadline", () => {
    const now = Date.parse("2026-10-09T03:30:00Z");
    expect(customLaunchReviewNeedsStart(approved, now)).toBe(true);
    expect(customLaunchReviewAllowsSigning(approved, now)).toBe(false);
    expect(customLaunchReviewAllowsSigning({ ...review, expiresAt: approved.expiresAt }, now)).toBe(false);
    const started = { ...approved, launchRequestedAt: new Date(now).toISOString(), launchDeadline: approved.expiresAt };
    expect(customLaunchReviewAllowsSigning(started, now)).toBe(true);
    expect(customLaunchReviewAllowsSigning(started, Date.parse(approved.expiresAt))).toBe(false);
  });
  it("keeps signing available after 23 hours and ends exactly at approval expiry", () => {
    const started = { ...approved, launchRequestedAt: review.approvedAt, launchDeadline: approved.expiresAt };
    expect(customLaunchReviewAllowsSigning(started, Date.parse(approved.expiresAt) - 1)).toBe(true);
    expect(customLaunchReviewAllowsSigning(started, Date.parse(approved.expiresAt))).toBe(false);
    expect(customLaunchReviewAllowsSigning({ ...started, launchDeadline: "2026-10-09T05:00:00Z" }, Date.parse(approved.expiresAt) - 1)).toBe(false);
  });
  it("marks pending applications overdue after 24 hours without changing their state", () => {
    const pending = { ...review, state: "pending" as const, approvedAt: null, expiresAt: null,
      reason: "Attach the deployment evidence for this submission." };
    const due = Date.parse(pending.submittedAt) + 86400000;
    expect(customLaunchReviewOverdue(pending, due - 1)).toBe(false);
    expect(customLaunchReviewOverdue(pending, due)).toBe(true);
    expect(customLaunchReviewLabel(pending, due)).toBe("Review pending");
    expect(customLaunchReviewDescription(pending, due - 1)).toContain("This submission is open");
    const guidance = customLaunchReviewDescription(pending, due);
    expect(guidance).toContain("Keep this submission.");
    expect(guidance).toContain("Review messages");
    expect(guidance).toContain("launch window starts after approval");
    expect(guidance).not.toContain(pending.reason);
  });
  it.each(["1", "4663", "8453", "999"] as const)("starts chain %s through the signed owner-bound backend", async chainId => {
    const owner = "0x2222222222222222222222222222222222222222" as const;
    const now = Date.parse("2026-10-09T03:30:00Z");
    const pending = { ...approved, chainId, controller: owner };
    const started = { ...pending, launchRequestedAt: new Date(now).toISOString(), launchDeadline: pending.expiresAt };
    expect(customLaunchReviewNeedsStart(pending, now)).toBe(true);
    const fetchBackend = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ review: started }));
    const route = createManualReviewStartBridgeV1({ authenticator: { authenticate: async () => ({ privyUserId: "did:privy:owner", privySessionId: "session", wallets: [owner] }) },
      backendBaseUrl: "https://api.programmable.market", websiteToken: "w".repeat(43), bffAssertionKeyV2: "b".repeat(43), fetchBackend });
    const request = (walletAddress: string = owner) => new Request("https://programmable.market/api/custom-launch-reviews/start", { method: "POST",
      headers: { Origin: "https://programmable.market", "Content-Type": "application/json" }, body: JSON.stringify({ chainId, launchId: review.reviewId, walletAddress }) });
    const response = await route(request());
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.review).toEqual(started);
    expect(customLaunchReviewNeedsStart(result.review, now)).toBe(false);
    expect(customLaunchReviewAllowsSigning(result.review, now)).toBe(true);
    const [url, init] = fetchBackend.mock.calls[0]!;
    expect(String(url)).toBe("https://api.programmable.market/v1/wallet-admin/custom-launch-reviews/start");
    expect(JSON.parse(String(init!.body))).toEqual({ chainId, launchId: review.reviewId });
    const headers = new Headers(init!.headers);
    expect(headers.get("X-Programmable-Wallet-Address")).toBe(owner);
    expect(headers.get("X-Programmable-Privy-User-Id")).toBe("did:privy:owner");
    const digest = `sha256:${createHash("sha256").update(String(init!.body)).digest("hex")}`;
    expect(headers.get("X-Programmable-Bff-Assertion-Body-Sha256")).toBe(digest);
    const signedFields = ["POST", new URL(String(url)).pathname, "did:privy:owner", owner,
      headers.get("X-Programmable-Bff-Assertion-Issued-At"), headers.get("X-Programmable-Bff-Assertion-Nonce"), digest];
    const signature = createHmac("sha256", "b".repeat(43))
      .update(`programmable.custom-launch-api.wallet-bff-assertion.v2\0${signedFields.join("\0")}`).digest("hex");
    expect(headers.get("X-Programmable-Bff-Assertion-Signature")).toBe(`hmac-sha256:${signature}`);
    expect((await route(request(WEBSITE_ADMIN_WALLET))).status).toBe(403);
    expect(fetchBackend).toHaveBeenCalledTimes(1);
  });
  it.each(["10", "01", "0x1", 1, 8453, null])("rejects unsupported or non-canonical start chain %s", async chainId => {
    const owner = "0x2222222222222222222222222222222222222222" as const;
    const fetchBackend = vi.fn<typeof fetch>();
    const route = createManualReviewStartBridgeV1({ authenticator: { authenticate: async () => ({ privyUserId: "did:privy:owner", privySessionId: "session", wallets: [owner] }) },
      backendBaseUrl: "https://api.programmable.market", websiteToken: "w".repeat(43), bffAssertionKeyV2: "b".repeat(43), fetchBackend });
    const response = await route(new Request("https://programmable.market/api/custom-launch-reviews/start", { method: "POST",
      body: JSON.stringify({ chainId, launchId: review.reviewId, walletAddress: owner }) }));
    expect(response.status).toBe(400);
    expect(fetchBackend).not.toHaveBeenCalled();
  });
  it("preserves preparation backoff and does not disguise authentication failures as transient", async () => {
    const owner = "0x2222222222222222222222222222222222222222" as const;
    const fetchBackend = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 503, headers: { "Retry-After": "45" } }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const route = createManualReviewStartBridgeV1({ authenticator: { authenticate: async () => ({ privyUserId: "did:privy:owner", privySessionId: "session", wallets: [owner] }) },
      backendBaseUrl: "https://api.programmable.market", websiteToken: "w".repeat(43), bffAssertionKeyV2: "b".repeat(43), fetchBackend });
    const request = () => new Request("https://programmable.market/api/custom-launch-reviews/start", { method: "POST",
      body: JSON.stringify({ chainId: "4663", launchId: review.reviewId, walletAddress: owner }) });
    const unavailable = await route(request());
    expect(unavailable.status).toBe(503); expect(unavailable.headers.get("Retry-After")).toBe("45");
    const unauthorized = await route(request());
    expect(unauthorized.status).toBe(401); expect(unauthorized.headers.get("Retry-After")).toBeNull();
  });
});


it("keeps concrete review feedback visible when a repack is also required", () => {
  const rejected = { ...review, state: "rejected" as const, reason: "Change the fee recipient and deadline", requiresRepack: true };
  expect(customLaunchReviewLabel(rejected)).toBe("Changes requested");
  expect(customLaunchReviewDescription(rejected)).toBe(rejected.reason);
  expect(customLaunchReviewLabel({ ...rejected, supersededBy: {reviewId: review.reviewId, launchId: review.reviewId} })).toBe("Replaced");
});
it("shows the reviewer request as the next step until the applicant responds", () => {
  const now = Date.parse("2026-10-11T12:00:00Z");
  const pending = { ...review, state: "pending" as const, approvedAt: null, expiresAt: null, revision: 3,
    discussion: [{ revision: 3, createdAt: "2026-10-10T12:00:00Z", author: "reviewer" as const, message: "Please link the source", links: [] }] };
  expect(customLaunchReviewLabel(pending)).toBe("Reply requested");
  expect(customLaunchReviewDescription(pending, now)).toBe("Open Review messages to see what the reviewer needs from you.");
  expect(customLaunchReviewAllowsSigning(pending)).toBe(false);
  const replied = { ...pending, revision: 4, discussion: [...pending.discussion,
    { revision: 4, createdAt: "2026-10-11T10:00:00Z", author: "applicant" as const, message: "I attached the source.", links: [] }] };
  expect(customLaunchReviewLabel(replied)).toBe("Review pending");
  expect(customLaunchReviewDescription(replied, now)).toContain("The review is taking longer than expected.");
  expect(customLaunchReviewAllowsSigning(replied)).toBe(false);
});
