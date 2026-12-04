import { assertNoTransaction, getTereo } from "../utils/tereo.js";
import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { BoundedCache } from "../utils/boundedCache.js";
import { RequestError } from "@tereo-io/sdk/handler";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";
import env from "../env.js";

// Reporting lines are Tereo's: Zeteo is not told when they change, so it
// cannot announce a change (standards 5.16) and the short expiry is the bound.
export const HIERARCHY_TTL_SECONDS = 30;

/**
 * Test hooks (`TEST_HOOKS`): the users whose reporting lines read as tereo
 * being unavailable, or as too large. Tereo cannot be made to fail on
 * request, nor to hold over 10,000 reports to one user within a test.
 */
export const TEST_REPORTS_UNAVAILABLE_KEY = "zeteo:test:reports_unavailable";
export const TEST_REPORTS_TOO_LARGE_KEY = "zeteo:test:reports_too_large";

/** Tereo could not say who is below a user: unreachable, erroring, or no such user. Fail closed. */
export class HierarchyUnavailableError extends Error {
  constructor(message = "The reporting lines are temporarily unavailable") {
    super(message);
    this.name = "HierarchyUnavailableError";
  }
}

/** Tereo refused the read as too large (over 10,000 users or 64 levels): it never returns a truncated list. */
export class HierarchyTooLargeError extends Error {
  constructor(message = "Too many users report to this user") {
    super(message);
    this.name = "HierarchyTooLargeError";
  }
}

/**
 * The most users whose reports this process keeps. An answer may hold up to
 * 10,000 ids, so the cap is what bounds the memory, whoever asks; the least
 * recently used goes first.
 */
export const HIERARCHY_CACHE_MAX_ENTRIES = 500;

const cache = new BoundedCache<string[]>(
  HIERARCHY_CACHE_MAX_ENTRIES,
  HIERARCHY_TTL_SECONDS * 1000
);

/** The number of cached answers (tests). */
export const hierarchyCacheSize = (): number => cache.size;

/** Forgets every cached answer (tests). */
export const clearHierarchyCache = (): void => cache.clear();

/**
 * The ids of every user below `userId` in tereo's reporting lines, at any depth, deactivated users
 * included, as tereo returns them. Cached 30 s per user in this process; a
 * failure is never cached.
 */
export const usersBelowFromTereo = async (
  userId: string
): Promise<string[]> => {
  assertNoTransaction("tereo listUserReports()");
  const hit = cache.get(userId);
  if (hit) return hit;
  let reports;
  try {
    reports = await getTereo().auth.listUserReports(userId, {
      transitive: true,
    });
  } catch (err) {
    if (err instanceof RequestError && err.httpStatus === 422) {
      throw new HierarchyTooLargeError();
    }
    logger.error({ err, userId }, "listing a user's reports failed");
    throw new HierarchyUnavailableError();
  }
  if (reports === null) {
    logger.error({ userId }, "tereo has no reporting lines for user");
    throw new HierarchyUnavailableError();
  }
  const ids = reports.map((r) => r.id);
  cache.set(userId, ids);
  return ids;
};

/** Throws what a test asked for with the hooks on: tereo unavailable or the answer too large. */
const injectedFailure = async (userId: string): Promise<void> => {
  let state: [number, number];
  try {
    state = await withinRedisTimeout(
      Promise.all([
        redis.sismember(TEST_REPORTS_UNAVAILABLE_KEY, userId),
        redis.sismember(TEST_REPORTS_TOO_LARGE_KEY, userId),
      ])
    );
  } catch (err) {
    logger.warn({ err }, "test hooks for reporting lines unreadable");
    throw new HierarchyUnavailableError();
  }
  if (state[0] === 1) throw new HierarchyUnavailableError();
  if (state[1] === 1) throw new HierarchyTooLargeError();
};

/**
 * The ids of every user below `userId` in tereo's reporting lines, at any
 * depth, deactivated users included. Throws `HierarchyUnavailableError` or
 * `HierarchyTooLargeError`, never answers with a partial list. With the test
 * hooks on, a test can make the read fail (`tests/support/hierarchy.ts`).
 */
export const usersBelow = async (userId: string): Promise<string[]> => {
  if (env.TEST_HOOKS) await injectedFailure(userId);
  return usersBelowFromTereo(userId);
};
