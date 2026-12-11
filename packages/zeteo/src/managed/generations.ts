import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";

/**
 * A managed table's cache generation: a counter that moves after every write
 * or schema change, so a dashboard result cached under the old one is no
 * longer read (it expires on its TTL).
 */
export const generationKey = (tableId: string): string =>
  `zeteo:tablegen:${tableId}`;

/**
 * Moves the table's generation on, after its change committed. Never throws:
 * Redis failing is logged, and a cached result then lives out its TTL.
 */
export const bumpGeneration = async (tableId: string): Promise<void> => {
  try {
    await withinRedisTimeout(redis.incr(generationKey(tableId)));
  } catch (err) {
    logger.warn({ err, tableId }, "bumping a table's cache generation failed");
  }
};

/**
 * The generation of each table (0 before its first change), or null when
 * Redis fails: the run then skips the cache, as on any cache error.
 */
export const generationsOf = async (
  tableIds: string[]
): Promise<Record<string, number> | null> => {
  if (tableIds.length === 0) return {};
  try {
    const values = await withinRedisTimeout(
      redis.mget(tableIds.map(generationKey))
    );
    return Object.fromEntries(
      tableIds.map((id, i) => [id, Number(values[i] ?? 0)])
    );
  } catch (err) {
    logger.warn({ err }, "reading table cache generations failed");
    return null;
  }
};
