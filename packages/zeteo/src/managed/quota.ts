import { sourceStoredBytes, storedBytes } from "../uploads/storage.js";
import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";
import { db } from "../utils/db/index.js";
import { randomUUID } from "crypto";
import env from "../env.js";

/**
 * The storage quota of managed tables. A row write notes its source in a
 * Redis set (`markWritten`); the refresh job's check drains the set
 * (`sweepManagedQuota`), measures each owner's stored bytes against
 * `UPLOAD_QUOTA_BYTES` and sets or clears `writesBlockedAt` on all their
 * upload sources. Up to one check interval of writes can go over the quota.
 */
export const WRITTEN_KEY = "zeteo:managed:written";
const LOCK_KEY = "zeteo:managed:quota-sweep";
const LOCK_SECONDS = 300;
const BATCH = 100;

// Deletes the lock only while it is still this holder's.
const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0`;

/** Notes that the source's data changed, after the write committed. Never throws: Redis failing is logged. */
export const markWritten = async (sourceId: string): Promise<void> => {
  try {
    await withinRedisTimeout(redis.sadd(WRITTEN_KEY, sourceId));
  } catch (err) {
    logger.warn({ err, sourceId }, "noting a managed write failed");
  }
};

/** Measures the owners of `sources` against the quota, and records each source's size. */
const measureOwners = async (
  sources: { id: string; ownerId: string | null }[],
  extraOwners: string[],
  now: Date
): Promise<void> => {
  const owners = new Set([
    ...sources.flatMap((s) => s.ownerId ?? []),
    ...extraOwners,
  ]);
  for (const ownerId of owners) {
    const bytes = await storedBytes(ownerId);
    await db.sources.setOwnerWritesBlocked(
      ownerId,
      bytes > env.UPLOAD_QUOTA_BYTES,
      now
    );
  }
  const sizes = await sourceStoredBytes(sources.map((s) => s.id));
  for (const [id, bytes] of sizes)
    await db.sources.setMeasuredSize(id, bytes, now);
};

/**
 * Measures the sources written since the last sweep, under its own Redis
 * lock (another replica sweeping means this one skips). Never throws: a
 * failure is logged and the unmeasured ids stay in the set.
 */
export const sweepManagedQuota = async (): Promise<void> => {
  const token = randomUUID();
  try {
    const got = await redis.set(LOCK_KEY, token, "EX", LOCK_SECONDS, "NX");
    if (got !== "OK") return;
    try {
      // Ids leave the set only once their owner is measured, so a crash
      // loses none. Owners already blocked are measured too, whatever freed
      // their bytes (a dropped table, a deleted source, a smaller upload).
      for (;;) {
        const ids = await redis.srandmember(WRITTEN_KEY, BATCH);
        if (ids.length === 0) break;
        const sources = await db.sources.listUploadOwners(ids);
        await measureOwners(sources, [], new Date());
        await redis.srem(WRITTEN_KEY, ...ids);
      }
      await measureOwners([], await db.sources.listBlockedOwners(), new Date());
    } finally {
      await redis.eval(RELEASE, 1, LOCK_KEY, token);
    }
  } catch (err) {
    logger.error({ err }, "managed storage quota sweep failed");
  }
};
