import { ifMatchPasses, parseEntityTagList, etagOf } from "../utils/etag.js";
import { PreconditionFailedError, ConflictError } from "../utils/errors.js";
import type { Request, RequestHandler, Response } from "express";
import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";
import { randomUUID } from "node:crypto";

/**
 * What a resource's ETag is computed over, from the representation its `GET`
 * returns: all of it by default. A resource leaves out fields that change
 * without anyone editing it (a saved query's `lastRunAt`, a source's refresh
 * counters), or an edit would be refused after someone merely ran or read it.
 */
export type VersionOf = (representation: unknown) => unknown;

const whole: VersionOf = (representation) => representation;

/** A version without the named top-level fields. */
export const without =
  (...fields: string[]): VersionOf =>
  (representation) => {
    if (!representation || typeof representation !== "object") {
      return representation;
    }
    const copy = { ...(representation as Record<string, unknown>) };
    for (const field of fields) delete copy[field];
    return copy;
  };

export type Kind = "etag" | "ifMatch";
const kinds = new WeakMap<RequestHandler, Kind>();

/**
 * The conditional-request role of a route handler: `etag` for a resource's
 * `GET` that sends an `ETag`, `ifMatch` for an update that honours
 * `If-Match`. The conventions test reads it to check every route is covered.
 */
export const conditionalOf = (handler: RequestHandler): Kind | undefined =>
  kinds.get(handler);

/**
 * Records `handler`'s conditional-request role for the conventions test: for
 * a route's own ETag or If-Match middleware (a row's, made from its
 * `version`), which stands in for `withEtag` or `ifMatch`.
 */
export const mark = (handler: RequestHandler, kind: Kind): RequestHandler => {
  kinds.set(handler, kind);
  return handler;
};

const VERSIONED = "versionedRepresentation";

/**
 * Makes `representation`, not the JSON sent, what the response's ETag (and an
 * update's `If-Match` on it) is computed over: for a set sent a page at a
 * time (a resource's shares, a source's measure editors), whose version is
 * the whole set's, whichever page was asked for.
 */
export const versionAs = (res: Response, representation: unknown): void => {
  res.locals[VERSIONED] = representation;
};

const versionedOf = (
  res: { locals: Record<string, unknown> },
  body: unknown
) => (VERSIONED in res.locals ? res.locals[VERSIONED] : body);

const logFailure = (err: unknown) =>
  logger.error({ err }, "Could not compute an ETag");

/**
 * Sends a resource `GET`'s `200` with the ETag of `version` of the JSON it
 * returns; give the resource's updates' `ifMatch` the same `version`.
 */
export const withEtagOf = (version: VersionOf): RequestHandler =>
  mark(function withEtag(_req, res, next) {
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      res.json = json;
      if (res.statusCode === 200) {
        try {
          res.setHeader("ETag", etagOf(version(versionedOf(res, body))));
        } catch (err) {
          logFailure(err);
        }
      }
      return json(body);
    };
    next();
  }, "etag");

/** Sends a resource `GET`'s `200` with the ETag of the JSON it returns. */
export const withEtag = withEtagOf(whole);

/**
 * What `read` would send for this request, without sending it: the
 * resource's current representation, whose ETag an update must match. A
 * `read` that answers anything but a 200 rejects with its error.
 */
const representation = (read: RequestHandler, req: Request): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const locals: Record<string, unknown> = {};
    const stub: { statusCode: number } & Record<string, unknown> = {
      statusCode: 200,
      locals,
      status(code: number) {
        stub.statusCode = code;
        return stub;
      },
      setHeader: () => stub,
      set: () => stub,
      type: () => stub,
      getHeader: () => undefined,
      json: (body: unknown) => resolve(versionedOf({ locals }, body)),
      send: (body: unknown) => resolve(versionedOf({ locals }, body)),
    };
    Promise.resolve(read(req, stub as unknown as Response, reject)).catch(
      reject
    );
  });

const LOCK_TTL_MS = 30_000;
const LOCK_RENEW_MS = 5_000;
const LOCK_WAIT_MS = 5_000;
const LOCK_POLL_MS = 50;

const RENEW_IF_OWNED = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE_IF_OWNED = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Takes the lock of one resource for a conditional update, waiting a few
 * seconds for another conditional update of it to end, and returns the
 * function that releases it. The lock keeps two updates that both name the
 * same version from both passing the check.
 */
const lockResource = async (name: string): Promise<() => Promise<void>> => {
  const key = `zeteo:if-match:${name}`;
  const token = randomUUID();
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const got = await withinRedisTimeout(
      redis.set(key, token, "PX", LOCK_TTL_MS, "NX")
    );
    if (got === "OK") break;
    if (Date.now() >= deadline) {
      throw new ConflictError(
        "Another update of this resource is still running; retry shortly",
        "update_in_progress"
      );
    }
    await sleep(LOCK_POLL_MS);
  }
  const timer = setInterval(() => {
    redis
      .eval(RENEW_IF_OWNED, 1, key, token, LOCK_TTL_MS)
      .catch((err: unknown) => logger.warn({ err }, "Lock renewal failed"));
  }, LOCK_RENEW_MS);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await withinRedisTimeout(redis.eval(RELEASE_IF_OWNED, 1, key, token)).catch(
      (err: unknown) => logger.warn({ err }, "Releasing a lock failed")
    );
  };
};

export interface IfMatchOptions {
  /**
   * The resource the update's `If-Match` is checked on, as a lock name; the
   * route's own URL by default. A sub-resource of another (a dashboard's
   * panel) names its parent.
   */
  lockOn?: (req: Request) => string;
}

const defaultLock = (req: Request) => req.baseUrl.replace(/\/+$/, "");

/**
 * An update that honours `If-Match`, with the ETag of the resource `read` (a
 * `GET` handler) returns for the same request: the update's own resource, or
 * the parent a sub-resource belongs to. Without the header the update runs as
 * before (the standard lets a service require it; zeteo does not). With it,
 * the update takes a lock on the resource, reads the resource as `read`
 * would answer it and compares: another version is `412
 * precondition_failed`, before anything is written. `*` matches any existing
 * resource. A resource `read` cannot find is the update's own `404`. Put it
 * after the route's guards and body parsing, so a caller who may not update
 * gets `403` first.
 *
 * Whether or not the header came, the response to a successful update
 * carries the ETag of the resource as `read` shows it afterwards, so the
 * client can go on from it.
 */
export const ifMatch = (
  read: RequestHandler,
  version: VersionOf = whole,
  { lockOn = defaultLock }: IfMatchOptions = {}
): RequestHandler =>
  mark(function requireCurrentEtag(req, res, next) {
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      res.json = json;
      if (res.statusCode !== 200 && res.statusCode !== 201) return json(body);
      representation(read, req).then(
        (written) => {
          try {
            res.setHeader("ETag", etagOf(version(written)));
          } catch (err) {
            logFailure(err);
          }
          json(body);
        },
        () => json(body)
      );
      return res;
    };

    const header = req.header("If-Match");
    const list = header === undefined ? null : parseEntityTagList(header);
    if (list === null || list === "*") return next();

    let release: (() => Promise<void>) | undefined;
    res.once("close", () => void release?.());
    (async () => {
      release = await lockResource(lockOn(req));
      let current: string;
      try {
        current = etagOf(version(await representation(read, req)));
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404) return next();
        throw err;
      }
      if (!ifMatchPasses(list, current)) throw new PreconditionFailedError();
      next();
    })().catch(next);
  }, "ifMatch");
