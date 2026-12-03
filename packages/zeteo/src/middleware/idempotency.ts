import type { NextFunction, Request, RequestHandler, Response } from "express";
import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { createHmac, randomUUID } from "node:crypto";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";
import { callerOf } from "./auth.js";
import env from "../env.js";
import {
  IdempotencyResponseNotStoredError,
  ServiceUnavailableError,
  IdempotencyKeyReusedError,
  IdempotencyInProgressError,
  BadRequestError,
} from "../utils/errors.js";

const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;

/** How long a response is kept for a repeat of its request. */
const RESULT_TTL_SECONDS = 24 * 60 * 60;
/** A claim lives this long without renewal, so a crashed pod's key frees itself. */
const CLAIM_TTL_SECONDS = 60;
const CLAIM_RENEW_MS = 5_000;
/** A response larger than this is sent but not kept: a repeat is told so. */
const MAX_STORED_BYTES = 1_000_000;
/**
 * How long a handler may run on after its client has gone before its claim is
 * released without a stored response: only a handler that never answers.
 */
const ABANDONED_HANDLER_MS = 5 * 60_000;

/** The headers a replay sends again with the stored status and body. */
const REPLAYED_HEADERS = ["content-type", "location", "etag"];

/**
 * Answers that hold for now, not for the request: who the caller is or what
 * they may do (401, 403), a timeout (408), a conflict with the current state
 * (409), too early (425), too many (429), and a 412 (the resource moved on).
 * Like a 5xx, none of them changed anything, and each may go otherwise on a
 * retry, so the claim is released and nothing is stored.
 */
const TRANSIENT = new Set([401, 403, 408, 409, 412, 425, 429]);

const isStored = (status: number) => status < 500 && !TRANSIENT.has(status);

interface Pending {
  state: "pending";
  hash: string;
  token: string;
}

interface Done {
  state: "done";
  hash: string;
  token: string;
  status: number;
  headers: Record<string, string>;
  /** The body as sent, base64; null when it was too large to keep. */
  body: string | null;
  createdAt: string;
}

const kinds = new WeakSet<RequestHandler>();

/** Whether `handler` is the `idempotent` middleware; read by the conventions test. */
export const isIdempotent = (handler: RequestHandler): boolean =>
  kinds.has(handler);

const canonicalJson = (value: unknown): string =>
  JSON.stringify(sortKeys(value));

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) out[k] = sortKeys(obj[k]);
    return out;
  }
  return value;
};

const hasBody = (req: Request) =>
  Number(req.header("Content-Length") ?? 0) > 0 ||
  req.header("Transfer-Encoding") !== undefined;

/**
 * What a repeat must match: method, URL and body, as an HMAC under a key
 * derived from the server's master key, so a stored hash of a body holding a
 * password cannot be checked against guesses. A body no parser has read cannot
 * be compared, so a key on one is refused.
 */
const hashRequest = (req: Request): string => {
  if (req.body === undefined && hasBody(req) && !req.readableEnded) {
    throw new BadRequestError(
      "invalid_idempotency_key",
      "Idempotency-Key needs a JSON body (or none) on this route"
    );
  }
  return createHmac("sha256", env.ZETEO_MASTER_KEY ?? "zeteo-test-key")
    .update(canonicalJson([req.method, req.originalUrl, req.body ?? null]))
    .digest("hex");
};

const chunkToBuffer = (chunk: unknown, encoding?: unknown): Buffer =>
  Buffer.isBuffer(chunk)
    ? chunk
    : typeof chunk === "string"
      ? Buffer.from(chunk, (encoding as BufferEncoding) ?? "utf8")
      : Buffer.from(chunk as Uint8Array);

const RENEW_IF_OWNED = `local v = redis.call("get", KEYS[1]) if v and cjson.decode(v).token == ARGV[1] then return redis.call("expire", KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE_IF_OWNED = `local v = redis.call("get", KEYS[1]) if v and cjson.decode(v).token == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
const STORE_IF_OWNED = `local v = redis.call("get", KEYS[1]) if v and cjson.decode(v).token == ARGV[1] then return redis.call("set", KEYS[1], ARGV[2], "EX", ARGV[3]) else return 0 end`;

const unavailable = (err: unknown) => {
  logger.error({ err }, "Redis unavailable while handling an idempotency key");
  return new ServiceUnavailableError(
    "Idempotency keys cannot be checked right now; retry shortly",
    1
  );
};

const parse = (text: string): Pending | Done => JSON.parse(text) as Pending;

const replay = (res: Response, done: Done) => {
  for (const [name, value] of Object.entries(done.headers)) {
    res.setHeader(name, value);
  }
  res.setHeader("Idempotent-Replayed", "true");
  res.status(done.status);
  res.end(Buffer.from(done.body ?? "", "base64"));
};

/**
 * `Idempotency-Key` on a signed-in `POST`. Without the header the request runs
 * as usual. With it, the first request runs and its response (status, body,
 * `Content-Type`, `Location` and `ETag`) is kept in Redis for 24 hours under
 * the caller and key; a repeat with the same method, URL and body gets that
 * response again with `Idempotent-Replayed: true`, a repeat with anything else
 * is `409 idempotency_key_reused`, and one sent while the first still runs is
 * `409 idempotency_key_in_progress`. A 5xx, or an answer that holds only for
 * now (401, 403, 408, 409, 412, 425, 429), is sent and not kept: the claim is
 * released, and a retry with the key runs the request again.
 *
 * The claim is held until the handler answers, whether or not its client is
 * still there, and the answer is kept either way: a client that timed out
 * retries into the kept response, never a second run. The response is held
 * back until it is kept. Redis being unavailable is `503`, not a request that
 * may run twice. Mount it after the route's guards and body parser.
 */
export const idempotent: RequestHandler = (req, res, next) => {
  const key = req.header("Idempotency-Key");
  if (key === undefined) return next();
  run(key, req, res, next).catch(next);
};
kinds.add(idempotent);

async function run(
  key: string,
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!KEY_PATTERN.test(key)) {
    throw new BadRequestError(
      "invalid_idempotency_key",
      "Idempotency-Key must be 1 to 255 visible ASCII characters"
    );
  }
  const hash = hashRequest(req);
  const redisKey = `zeteo:idempotency:${callerOf(req).userId}:${key}`;
  const token = randomUUID();
  const pending: Pending = { state: "pending", hash, token };

  const claimed = await withinRedisTimeout(
    redis.set(redisKey, JSON.stringify(pending), "EX", CLAIM_TTL_SECONDS, "NX")
  ).catch((err: unknown) => {
    throw unavailable(err);
  });

  if (claimed !== "OK") {
    const text = await withinRedisTimeout(redis.get(redisKey)).catch(
      (err: unknown) => {
        throw unavailable(err);
      }
    );
    // Released between the two commands: the request is the first again.
    if (text === null) return run(key, req, res, next);
    const existing = parse(text);
    if (existing.hash !== hash) throw new IdempotencyKeyReusedError();
    if (existing.state === "pending") throw new IdempotencyInProgressError();
    if (existing.body === null) throw new IdempotencyResponseNotStoredError();
    replay(res, existing);
    return;
  }

  const write = res.write.bind(res);
  const end = res.end.bind(res);
  const chunks: Buffer[] = [];
  let finished = false;
  const renew = setInterval(() => {
    redis
      .eval(RENEW_IF_OWNED, 1, redisKey, token, CLAIM_TTL_SECONDS)
      .catch((err: unknown) => logger.warn({ err }, "Claim renewal failed"));
  }, CLAIM_RENEW_MS);
  renew.unref();

  const release = () =>
    withinRedisTimeout(redis.eval(RELEASE_IF_OWNED, 1, redisKey, token)).catch(
      (err: unknown) => logger.warn({ err }, "Releasing a claim failed")
    );
  const abandoned = { timer: undefined as NodeJS.Timeout | undefined };

  res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
    chunks.push(chunkToBuffer(chunk, encoding));
    const done = typeof encoding === "function" ? encoding : cb;
    if (typeof done === "function") done();
    return true;
  }) as Response["write"];

  res.end = ((chunk?: unknown, encoding?: unknown) => {
    if (finished) return res;
    finished = true;
    if (chunk !== undefined && typeof chunk !== "function") {
      chunks.push(chunkToBuffer(chunk, encoding));
    }
    res.write = write;
    res.end = end;
    clearTimeout(abandoned.timer);
    clearInterval(renew);
    const body = Buffer.concat(chunks);
    const flush = () => end(body);
    if (!isStored(res.statusCode)) {
      void release().then(flush);
      return res;
    }
    const headers: Record<string, string> = {};
    for (const name of REPLAYED_HEADERS) {
      const value = res.getHeader(name);
      if (value !== undefined) headers[name] = String(value);
    }
    const done: Done = {
      state: "done",
      hash,
      token,
      status: res.statusCode,
      headers,
      body: body.length > MAX_STORED_BYTES ? null : body.toString("base64"),
      createdAt: new Date().toISOString(),
    };
    withinRedisTimeout(
      redis.eval(
        STORE_IF_OWNED,
        1,
        redisKey,
        token,
        JSON.stringify(done),
        RESULT_TTL_SECONDS
      )
    ).then(
      () => flush(),
      (err: unknown) => {
        // The write committed: the client gets its answer, and a retry runs
        // again once the claim expires.
        logger.error({ err }, "Could not keep an idempotent response");
        flush();
      }
    );
    return res;
  }) as Response["end"];

  res.once("close", () => {
    if (finished) return;
    abandoned.timer = setTimeout(() => {
      logger.warn(
        { route: req.originalUrl },
        "Idempotent handler never answered its departed client; claim released"
      );
      clearInterval(renew);
      void release();
    }, ABANDONED_HANDLER_MS);
    abandoned.timer.unref();
  });

  next();
}
