import { RateLimiterRedis, RateLimiterRes } from "rate-limiter-flexible";
import type { NextFunction, Request, Response } from "express";
import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { TooManyRequestsError } from "../utils/errors.js";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";
import { callerOf } from "./auth.js";
import type { Redis } from "ioredis";
import env from "../env.js";

// One fixed one-second window, as tereo's `rateLimitGeneral`. The count lives
// in Redis, so every replica enforces the same budget. Redis that is not
// ready, fails or does not answer in time lets the request through (logged at
// warn), so a Redis outage does not take the API down; zeteo guards no
// credential here, tereo does.
const WINDOW_SECONDS = 1;

export interface RateLimiterOptions {
  keyPrefix: string;
  /** Requests one key may make in a window. */
  points: number;
  /** What a request is counted under. */
  key: (req: Request) => string;
  /** The Redis to count in; the shared client unless a test passes another. */
  storeClient?: Redis;
}

const setRateLimitHeaders = (
  res: Response,
  limiterRes: RateLimiterRes,
  points: number
): void => {
  res.setHeader("X-RateLimit-Limit", points);
  res.setHeader(
    "X-RateLimit-Remaining",
    Math.max(0, points - limiterRes.consumedPoints)
  );
  res.setHeader(
    "X-RateLimit-Reset",
    new Date(Date.now() + limiterRes.msBeforeNext).toISOString()
  );
};

/**
 * Counts each request under `key(req)` and refuses one past `points` in the
 * second with `429 too_many_requests` and `Retry-After`. Every answer, passed
 * or refused, carries `X-RateLimit-Limit`, `-Remaining` and `-Reset`.
 */
export const createRateLimiter = (options: RateLimiterOptions) => {
  const { keyPrefix, points, key } = options;
  const limiter = new RateLimiterRedis({
    storeClient: options.storeClient ?? redis,
    keyPrefix,
    points,
    duration: WINDOW_SECONDS,
    rejectIfRedisNotReady: true,
  });

  return async (req: Request, res: Response, next: NextFunction) => {
    let counted: RateLimiterRes;
    try {
      counted = await withinRedisTimeout(limiter.consume(key(req), 1));
    } catch (err) {
      if (!(err instanceof RateLimiterRes)) {
        logger.warn({ err, keyPrefix }, "rate limiter unavailable; allowing");
        next();
        return;
      }
      const retryAfter = Math.max(1, Math.ceil(err.msBeforeNext / 1000));
      logger.warn(
        { keyPrefix, key: key(req), retryAfter, method: req.method },
        "rate limit exceeded"
      );
      setRateLimitHeaders(res, err, points);
      next(new TooManyRequestsError(retryAfter));
      return;
    }
    setRateLimitHeaders(res, counted, points);
    next();
  };
};

/**
 * Per client address, before `authenticate`, so a flood of missing or bad
 * tokens is bounded without verifying any of them. Set above the per-user
 * limit so users behind one address reach their own limit first.
 */
export const rateLimitPreAuth = createRateLimiter({
  keyPrefix: "zeteo:ratelimit:preauth",
  points: env.RATE_LIMIT_PRE_AUTH_PER_SECOND,
  key: (req) => `ip:${req.ip ?? req.socket.remoteAddress ?? "unknown"}`,
});

/** Per user (a service account is a user), after `authenticate`. */
export const rateLimitGeneral = createRateLimiter({
  keyPrefix: "zeteo:ratelimit:general",
  points: env.RATE_LIMIT_PER_SECOND,
  key: (req) => `user:${callerOf(req).userId}`,
});
