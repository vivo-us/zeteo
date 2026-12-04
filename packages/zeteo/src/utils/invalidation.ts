import { withinRedisTimeout } from "./redisTimeout.js";
import { closeRedisClient, redis } from "./redis.js";
import type { Redis } from "ioredis";
import { logger } from "./logger.js";

// In-process caches of state Zeteo owns, dropped on every pod at once when it
// changes (standards 5.16): the change is announced on one Redis channel, and
// each pod's subscriber drops its copy. A pod that misses an announcement
// (Redis down, a reconnect) still drops its copy when the cache's own expiry
// comes round.

const CHANNEL = "zeteo:invalidate";

/** What a cache is announced as. */
export type CacheTopic = "calendar";

const handlers = new Map<CacheTopic, () => void>();
let subscriber: Redis | null = null;

/** Runs `drop` on this pod whenever `topic` is announced, from any pod. */
export const onInvalidate = (topic: CacheTopic, drop: () => void): void => {
  handlers.set(topic, drop);
};

/**
 * Drops `topic`'s cache here and tells every other pod to. Called after the
 * change commits; an announcement that fails is logged, and the other pods'
 * copies lapse at their expiry.
 */
export const announce = async (topic: CacheTopic): Promise<void> => {
  handlers.get(topic)?.();
  try {
    await withinRedisTimeout(redis.publish(CHANNEL, topic));
  } catch (err) {
    logger.warn({ err, topic }, "Could not announce a cache invalidation");
  }
};

/** Subscribes this process to the announcements, on a connection of its own. */
export const startInvalidations = async (): Promise<void> => {
  if (subscriber) return;
  const client = redis.duplicate();
  client.on("error", (err) => {
    logger.error({ err }, "Redis invalidation subscriber error");
  });
  client.on("message", (_channel: string, message: string) => {
    handlers.get(message as CacheTopic)?.();
  });
  subscriber = client;
  await client.connect();
  await client.subscribe(CHANNEL);
};

export const stopInvalidations = async (): Promise<void> => {
  const client = subscriber;
  subscriber = null;
  if (client) await closeRedisClient(client);
};
