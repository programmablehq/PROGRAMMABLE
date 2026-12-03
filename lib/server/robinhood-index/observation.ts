import { open } from "node:fs/promises";
import { constants } from "node:fs";
import { indexObservation, projectionCompletedAt, type RobinhoodSnapshot } from "./model";

type Saved = { etag: string; snapshot: RobinhoodSnapshot };
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

/** An unchanged whole feed and an empty finalized Router range cover only the
 * exact stored version that the background verifier inspected. */
export function withIndexObservation(saved: Saved, proof: unknown, commit: string | undefined, now = Date.now()) {
  const snapshot = saved.snapshot, lane = snapshot.launchProjections;
  if (!commit || !/^[a-f0-9]{40}$/.test(commit) || !object(proof) || proof.version !== 1
    || proof.chainId !== 4663 || proof.websiteCommit !== commit || proof.etag !== saved.etag
    || !/^"[a-f0-9]{32}"$/i.test(saved.etag) || !digest(proof.feedRevision)
    || !lane || lane.nextCursor !== null || !snapshot.cursor || snapshot.pending
    || snapshot.cursor.number !== snapshot.finalizedBlock || proof.completedAt !== projectionCompletedAt(lane)
    || typeof proof.completedAt !== "string" || typeof proof.checkedAt !== "string"
    || !object(proof.routerBase) || proof.routerBase.number !== snapshot.cursor.number
    || proof.routerBase.hash !== snapshot.cursor.hash || !object(proof.routerThrough)) return snapshot;
  const checked = Date.parse(proof.checkedAt), completed = Date.parse(proof.completedAt);
  const { number, hash } = proof.routerThrough;
  if (!Number.isFinite(checked) || !Number.isFinite(completed) || checked > now || now - checked > 300_000
    || checked < Math.max(completed, Date.parse(snapshot.updatedAt)) || checked + 300_000 - completed >= 86_400_000
    || typeof number !== "string" || !/^(0|[1-9]\d{0,19})$/.test(number)
    || typeof hash !== "string" || !/^0x[a-f0-9]{64}$/i.test(hash)
    || BigInt(number) < BigInt(snapshot.cursor.number)
    || (number === snapshot.cursor.number && hash.toLowerCase() !== snapshot.cursor.hash.toLowerCase())) return snapshot;
  return { ...snapshot, [indexObservation]: { checkedAt: proof.checkedAt, routerThrough: { number, hash } } };
}

// Only the co-located operator sets this optional path. Remote deployments use
// the canonical Blob's ordinary timestamps when no observation is available.
export async function readObservedSnapshot(saved: Saved | null) {
  if (!saved) return null;
  const file = process.env.PROGRAMMABLE_ROBINHOOD_INDEX_OBSERVATION_FILE;
  if (!file) return saved.snapshot;
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || (stat.mode & 0o022) !== 0 || stat.size > 4096) return saved.snapshot;
      const data = Buffer.alloc(4097);
      const { bytesRead } = await handle.read(data, 0, data.length, 0);
      if (bytesRead !== stat.size) return saved.snapshot;
      return withIndexObservation(saved, JSON.parse(data.toString("utf8", 0, bytesRead)), process.env.VERCEL_GIT_COMMIT_SHA);
    } finally { await handle.close(); }
  } catch { return saved.snapshot; }
}
