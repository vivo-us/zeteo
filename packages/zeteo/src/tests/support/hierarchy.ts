import { redis } from "../../utils/redis.js";
import {
  TEST_REPORTS_TOO_LARGE_KEY,
  TEST_REPORTS_UNAVAILABLE_KEY,
} from "../../grants/hierarchy.js";

// The one thing about reporting lines Tereo cannot do on request: fail. Real
// reporting lines are set with `setReportsTo` in `support/tereo.ts`.

/** Makes reading `userId`'s reports fail as tereo being unavailable, or too large (the test hooks). */
export const failTestReports = async (
  userId: string,
  kind: "unavailable" | "too_large"
) => {
  await redis.sadd(
    kind === "unavailable"
      ? TEST_REPORTS_UNAVAILABLE_KEY
      : TEST_REPORTS_TOO_LARGE_KEY,
    userId
  );
};

/** Forgets the failures set for the user. */
export const clearTestReports = async (userId: string) => {
  await Promise.all([
    redis.srem(TEST_REPORTS_UNAVAILABLE_KEY, userId),
    redis.srem(TEST_REPORTS_TOO_LARGE_KEY, userId),
  ]);
};
