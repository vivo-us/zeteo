import type { NextFunction, Request, RequestHandler, Response } from "express";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { acceptsGzip } from "../export/httpSink.js";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";
import { Transform } from "node:stream";
import { gunzipSync } from "node:zlib";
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
export const MAX_STORED_BYTES = 1_000_000;
/**
 * How long a handler may run on after its client has gone before its claim is
 * released without a stored response: only a handler that never answers.
 */
const ABANDONED_HANDLER_MS = 5 * 60_000;

/** The headers a replay sends again with the stored status and body, beside every `X-Zeteo-*`. */
const REPLAYED_HEADERS = [
  "content-type",
  "location",
  "etag",
  "content-encoding",
  "content-disposition",
  "cache-control",
  "vary",
  "trailer",
];
const REPLAYED_PREFIX = "x-zeteo-";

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
  /** Null while a raw body is still being read: known only once it has been. */
  hash: string | null;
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
  /** HTTP trailers sent after the body (a CSV export's status). */
  trailers?: Record<string, string>;
  createdAt: string;
}

interface Options {
  /**
   * Sends the response as the handler writes it, keeping a copy of up to
   * `MAX_STORED_BYTES`, instead of holding it back until it is stored: for a
   * streamed read (an export, a dashboard's run), which may be far larger
   * and must reach its client as it goes.
   */
  stream?: boolean;
  /**
   * The body no parser reads: the request is compared by a digest of its
   * bytes, taken as the handler reads it through `req.pipe`, at most this
   * many bytes on a repeat. For a multipart upload.
   */
  rawBodyMaxBytes?: () => number;
}

const kinds = new WeakSet<RequestHandler>();

/** Whether `handler` is an `idempotent` middleware; read by the conventions test. */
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
 * What a repeat must match: method, URL and body (as parsed, or a raw body's
 * digest), as an HMAC under a key derived from the server's master key, so a
 * stored hash of a body holding a password cannot be checked against guesses.
 */
const fingerprint = (req: Request, body: unknown): string =>
  createHmac("sha256", env.ZETEO_MASTER_KEY ?? "zeteo-test-key")
    .update(canonicalJson([req.method, req.originalUrl, body]))
    .digest("hex");

/** A parsed body's fingerprint. A body no parser has read cannot be compared, so a key on one is refused. */
const hashRequest = (req: Request): string => {
  if (req.body === undefined && hasBody(req) && !req.readableEnded) {
    throw new BadRequestError(
      "invalid_idempotency_key",
      "Idempotency-Key needs a JSON body (or none) on this route"
    );
  }
  return fingerprint(req, req.body ?? null);
};

const rawFingerprint = (req: Request, digest: string) =>
  fingerprint(req, { sha256: digest });

/** The multipart boundary a request's `Content-Type` names, if any. */
const boundaryOf = (req: Request): Buffer | null => {
  const match = /;\s*boundary="?([^";]+)"?/i.exec(
    req.header("Content-Type") ?? ""
  );
  return match ? Buffer.from(match[1]!, "latin1") : null;
};

/**
 * A digest of a body's bytes with its multipart boundary left out: a client
 * builds a new boundary each time it builds the form, so a retry of the same
 * file differs from the first only there. Every occurrence is hashed as one
 * fixed marker; a match split across two chunks is found by carrying the
 * last bytes of one chunk over to the next.
 */
const bodyHasher = (boundary: Buffer | null) => {
  const hash = createHash("sha256");
  let carry = Buffer.alloc(0);
  return {
    update: (chunk: Buffer) => {
      if (!boundary || boundary.length === 0) {
        hash.update(chunk);
        return;
      }
      const buf = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk;
      let start = 0;
      for (;;) {
        const at = buf.indexOf(boundary, start);
        if (at < 0) break;
        hash.update(buf.subarray(start, at));
        hash.update("\u0000boundary\u0000");
        start = at + boundary.length;
      }
      // A boundary that begins in the last bytes may end in the next chunk.
      const keepFrom = Math.max(start, buf.length - (boundary.length - 1));
      hash.update(buf.subarray(start, keepFrom));
      carry = Buffer.from(buf.subarray(keepFrom));
    },
    digest: (): string => {
      hash.update(carry);
      return hash.digest("hex");
    },
  };
};

/**
 * Digests the raw body as the handler reads it: its `req.pipe` goes through
 * a pass-through that hashes each chunk on the way. Returns the digest once
 * the body has been read to its end, null before (or if it never is).
 */
const digestAsRead = (req: Request): (() => string | null) => {
  const hash = bodyHasher(boundaryOf(req));
  let digest: string | null = null;
  const pipe = req.pipe.bind(req);
  req.pipe = ((dest: NodeJS.WritableStream, options?: { end?: boolean }) => {
    const tee = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
      flush(done) {
        digest = hash.digest();
        done();
      },
    });
    pipe(tee);
    return tee.pipe(dest, options);
  }) as Request["pipe"];
  return () => digest;
};

/** Reads the raw body to its end for its digest; null once it passes `maxBytes`, when reading stops. */
const readDigest = (req: Request, maxBytes: number): Promise<string | null> =>
  new Promise((resolve, reject) => {
    const hash = bodyHasher(boundaryOf(req));
    let bytes = 0;
    const settle = (result: () => void) => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      result();
    };
    const onData = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        req.pause();
        settle(() => resolve(null));
        return;
      }
      hash.update(chunk);
    };
    const onEnd = () => settle(() => resolve(hash.digest()));
    const onError = (err: Error) => settle(() => reject(err));
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
  });

/** Answers without reading the rest of the body: the connection closes once the answer is sent. */
const cutAfterAnswer = (req: Request, res: Response) => {
  if (req.complete) return;
  res.setHeader("Connection", "close");
  res.once("finish", () => req.destroy());
};

const chunkToBuffer = (chunk: unknown, encoding?: unknown): Buffer =>
  Buffer.isBuffer(chunk)
    ? chunk
    : typeof chunk === "string"
      ? Buffer.from(
          chunk,
          typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8"
        )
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

const headersToReplay = (res: Response): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(res.getHeaders())) {
    if (value === undefined) continue;
    if (REPLAYED_HEADERS.includes(name) || name.startsWith(REPLAYED_PREFIX)) {
      headers[name] = String(value);
    }
  }
  return headers;
};

const replay = (req: Request, res: Response, done: Done) => {
  const headers = { ...done.headers };
  let body = Buffer.from(done.body ?? "", "base64");
  // Kept as sent to a client that took gzip; this one may not.
  if (
    headers["content-encoding"] === "gzip" &&
    !acceptsGzip(req.headers["accept-encoding"])
  ) {
    body = gunzipSync(body);
    delete headers["content-encoding"];
  }
  for (const [name, value] of Object.entries(headers)) {
    res.setHeader(name, value);
  }
  res.setHeader("Idempotent-Replayed", "true");
  res.status(done.status);
  if (done.trailers && Object.keys(done.trailers).length > 0) {
    // Trailers travel only in a chunked body: written, not ended with it.
    res.write(body);
    res.addTrailers(done.trailers);
    res.end();
  } else {
    res.end(body);
  }
};

/**
 * `Idempotency-Key` on a signed-in `POST`. Without the header the request runs
 * as usual. With it, the first request runs and its response (status, body,
 * `Content-Type`, `Location`, `ETag`, `Content-Encoding`, `Content-Disposition`,
 * `Cache-Control`, `Vary`, `Trailer`, every `X-Zeteo-*` and any trailers) is
 * kept in Redis for 24 hours under the caller and key; a repeat with the same
 * method, URL and body gets that response again with `Idempotent-Replayed:
 * true`, a repeat with anything else is `409 idempotency_key_reused`, and one
 * sent while the first still runs is `409 idempotency_key_in_progress`. A
 * response over `MAX_STORED_BYTES` is sent but not kept: a repeat is `409
 * idempotency_response_not_stored`. A 5xx, or an answer that holds only for
 * now (401, 403, 408, 409, 412, 425, 429), is sent and not kept: the claim is
 * released, and a retry with the key runs the request again.
 *
 * The claim is held until the handler answers, whether or not its client is
 * still there, and the answer is kept either way: a client that timed out
 * retries into the kept response, never a second run. The response is held
 * back until it is kept. Redis being unavailable is `503`, not a request that
 * may run twice. Mount it after the route's guards and body parser.
 */
const idempotentWith = (options: Options): RequestHandler => {
  const handler: RequestHandler = (req, res, next) => {
    const key = req.header("Idempotency-Key");
    if (key === undefined) return next();
    run(key, req, res, next, options).catch(next);
  };
  kinds.add(handler);
  return handler;
};

/** For a `POST` whose JSON response is held back until it is kept. */
export const idempotent: RequestHandler = idempotentWith({});

/**
 * For a streamed read (an export, a dashboard's run): the response reaches the
 * client as it is written, and a copy of up to `MAX_STORED_BYTES` is kept
 * once it has ended. A stream cut before its end (the client gone, a failure
 * part-way, which ends the connection without its last chunk) keeps nothing
 * and releases the key at once, so a retry runs again.
 */
export const idempotentStream: RequestHandler = idempotentWith({
  stream: true,
});

/**
 * For a `POST` whose raw body the handler reads itself through `req.pipe`
 * (a multipart upload): the request is compared by its bytes' digest, its
 * multipart boundary left out. A repeat
 * of a kept response reads its body (up to `maxBytes()`) to compare it; one
 * that comes while the first runs is answered at once. The response is sent
 * as written and kept after, as for a stream: a handler that undoes its work
 * when its client leaves before the response has ended must not see it held
 * back.
 */
export const idempotentRawBody = (maxBytes: () => number): RequestHandler =>
  idempotentWith({ stream: true, rawBodyMaxBytes: maxBytes });

async function run(
  key: string,
  req: Request,
  res: Response,
  next: NextFunction,
  options: Options
): Promise<void> {
  if (!KEY_PATTERN.test(key)) {
    throw new BadRequestError(
      "invalid_idempotency_key",
      "Idempotency-Key must be 1 to 255 visible ASCII characters"
    );
  }
  const raw = options.rawBodyMaxBytes !== undefined;
  const hash = raw ? null : hashRequest(req);
  const redisKey = `zeteo:idempotency:${callerOf(req).userId}:${key}`;
  const token = randomUUID();
  const pending: Pending = { state: "pending", hash, token };

  const claimed = await withinRedisTimeout(
    redis.set(redisKey, JSON.stringify(pending), "EX", CLAIM_TTL_SECONDS, "NX")
  ).catch((err: unknown) => {
    if (raw) cutAfterAnswer(req, res);
    throw unavailable(err);
  });

  if (claimed !== "OK") {
    const text = await withinRedisTimeout(redis.get(redisKey)).catch(
      (err: unknown) => {
        if (raw) cutAfterAnswer(req, res);
        throw unavailable(err);
      }
    );
    // Released between the two commands: the request is the first again.
    if (text === null) return run(key, req, res, next, options);
    const existing = parse(text);
    if (existing.state === "pending") {
      if (raw) cutAfterAnswer(req, res);
      else if (existing.hash !== hash) throw new IdempotencyKeyReusedError();
      throw new IdempotencyInProgressError();
    }
    let mine = hash;
    if (raw) {
      const digest = await readDigest(req, options.rawBodyMaxBytes!());
      // Longer than any body a kept response came from: another request.
      if (digest === null) {
        cutAfterAnswer(req, res);
        throw new IdempotencyKeyReusedError();
      }
      mine = rawFingerprint(req, digest);
    }
    if (existing.hash !== mine) throw new IdempotencyKeyReusedError();
    if (existing.body === null) throw new IdempotencyResponseNotStoredError();
    replay(req, res, existing);
    return;
  }

  const bodyDigest = raw ? digestAsRead(req) : null;
  const write = res.write.bind(res);
  const end = res.end.bind(res);
  const addTrailers = res.addTrailers.bind(res);
  const chunks: Buffer[] = [];
  let kept = 0;
  let overflow = false;
  let trailers: Record<string, string> | undefined;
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

  const keep = (chunk: unknown, encoding?: unknown) => {
    if (chunk === undefined || chunk === null || typeof chunk === "function") {
      return;
    }
    const buffer = chunkToBuffer(chunk, encoding);
    if (options.stream) {
      // Only what may be kept is held: the rest has gone to the client.
      if (overflow || kept + buffer.length > MAX_STORED_BYTES) {
        overflow = true;
        chunks.length = 0;
        return;
      }
      kept += buffer.length;
    }
    chunks.push(buffer);
  };

  /** Keeps the response for a repeat, or releases the claim when it is not to be kept. */
  const store = async (body: Buffer): Promise<void> => {
    const finalHash = raw ? bodyDigest!() : hash;
    if (!isStored(res.statusCode) || finalHash === null) {
      await release();
      return;
    }
    const done: Done = {
      state: "done",
      hash: raw ? rawFingerprint(req, finalHash) : finalHash,
      token,
      status: res.statusCode,
      headers: headersToReplay(res),
      body:
        overflow || body.length > MAX_STORED_BYTES
          ? null
          : body.toString("base64"),
      ...(trailers && { trailers }),
      createdAt: new Date().toISOString(),
    };
    await withinRedisTimeout(
      redis.eval(
        STORE_IF_OWNED,
        1,
        redisKey,
        token,
        JSON.stringify(done),
        RESULT_TTL_SECONDS
      )
    ).catch((err: unknown) => {
      // The write committed: the client gets its answer, and a retry runs
      // again once the claim expires.
      logger.error({ err }, "Could not keep an idempotent response");
    });
  };

  res.addTrailers = ((headers: Record<string, string>) => {
    trailers = { ...trailers };
    for (const [name, value] of Object.entries(headers)) {
      trailers[name] = String(value);
    }
    return addTrailers(headers);
  }) as Response["addTrailers"];

  res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
    keep(chunk, encoding);
    if (options.stream) {
      return (write as (...args: unknown[]) => boolean)(chunk, encoding, cb);
    }
    const done = typeof encoding === "function" ? encoding : cb;
    if (typeof done === "function") done();
    return true;
  }) as Response["write"];

  res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown) => {
    if (finished) return res;
    finished = true;
    keep(chunk, encoding);
    res.write = write;
    res.end = end;
    clearTimeout(abandoned.timer);
    clearInterval(renew);
    const body = Buffer.concat(chunks);
    if (options.stream) {
      (end as (...args: unknown[]) => Response)(chunk, encoding, cb);
      void store(body);
      return res;
    }
    void store(body).then(() => end(body));
    return res;
  }) as Response["end"];

  res.once("close", () => {
    if (finished) return;
    if (options.stream) {
      // Cut before its end: what was sent is not the response, and a read
      // changed nothing, so a retry may run at once.
      finished = true;
      clearInterval(renew);
      void release();
      return;
    }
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
