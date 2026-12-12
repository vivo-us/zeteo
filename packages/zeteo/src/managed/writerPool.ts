import { settingsFromUrl } from "../sources/connect.js";
import { assertManagedOn } from "./writerRole.js";
import { logger } from "../utils/logger.js";
import env from "../env.js";
import pg from "pg";
import {
  ServiceUnavailableError,
  UploadSourceBusyError,
  isDatabaseBusy,
} from "../utils/errors.js";

const CONNECT_TIMEOUT_MS = 5000;
const QUERY_TIMEOUT_MS = 30_000;
/** A write waits this long for a row or table lock before it is `upload_source_busy`. */
const LOCK_TIMEOUT_MS = 5_000;
/** The longest a write's transaction runs: no statement starts after it (`upload_source_busy`). */
export const WRITE_TRANSACTION_MS = 30_000;
const BUSY_RETRY_AFTER_SECONDS = 1;

/**
 * COMMIT failed: a deferred foreign key found a parent gone since the write
 * checked it. The database's error is its `cause`.
 */
export class CommitFailedError extends Error {
  constructor(cause: unknown) {
    super("The write could not be committed", { cause });
    this.name = "CommitFailedError";
  }
}

/** `client` whose `query` refuses to start once `deadline` has passed. */
const timeLimited = (client: pg.PoolClient, deadline: number): pg.PoolClient =>
  new Proxy(client, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (prop !== "query") return value.bind(target);
      return (...args: unknown[]) =>
        Date.now() > deadline
          ? Promise.reject(new UploadSourceBusyError())
          : (value as (...a: unknown[]) => unknown).apply(target, args);
    },
  });

const START = [
  "BEGIN",
  // Foreign keys are checked at COMMIT: the write's own reference check, as
  // the caller, answers first and in a fixed order, so the database never
  // tells which hidden parent value exists.
  "SET CONSTRAINTS ALL DEFERRED",
  `SET LOCAL lock_timeout = ${LOCK_TIMEOUT_MS}`,
  `SET LOCAL idle_in_transaction_session_timeout = ${WRITE_TRANSACTION_MS}`,
].join("; ");

let pool: pg.Pool | null = null;

const openPool = (): pg.Pool => {
  const parsed = settingsFromUrl(env.MANAGED_WRITER_URL!, "MANAGED_WRITER_URL");
  if ("problem" in parsed) {
    logger.error({ problem: parsed.problem }, "managed writer misconfigured");
    throw new Error(parsed.problem);
  }
  const { settings } = parsed;
  const created = new pg.Pool({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    user: settings.user,
    password: settings.password,
    ssl:
      settings.tls === "off"
        ? false
        : { rejectUnauthorized: settings.tls === "verify" },
    application_name: "zeteo-managed-writer",
    max: env.MANAGED_WRITER_POOL_SIZE,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
    statement_timeout: QUERY_TIMEOUT_MS,
  });
  // An idle connection the server closed must not crash the process.
  created.on("error", (err) => {
    logger.warn({ err }, "managed writer pool connection error");
  });
  return created;
};

/**
 * Runs `fn` on the writer login (`MANAGED_WRITER_URL`) inside one transaction:
 * committed when `fn` returns, rolled back when it throws. Foreign keys are
 * deferred to COMMIT (a failure there is `CommitFailedError`), a lock wait is
 * limited to 5 s and the transaction to `WRITE_TRANSACTION_MS`. No free
 * connection in time is `503 temporarily_unavailable`. Throws
 * `ManagedTablesNotConfiguredError` when managed tables are off.
 */
export const withWriter = async <T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> => {
  assertManagedOn();
  pool ??= openPool();
  let client: pg.PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    if (isDatabaseBusy(err)) {
      throw new ServiceUnavailableError(
        "Row writes are busy; retry the request shortly",
        BUSY_RETRY_AFTER_SECONDS
      );
    }
    throw err;
  }
  const deadline = Date.now() + WRITE_TRANSACTION_MS;
  let broken = false;
  try {
    await client.query(START);
    const result = await fn(timeLimited(client, deadline));
    try {
      await client.query("COMMIT");
    } catch (err) {
      throw new CommitFailedError(err);
    }
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      broken = true;
      logger.warn({ err: rollbackErr }, "managed writer rollback failed");
    }
    throw err;
  } finally {
    client.release(broken ? true : undefined);
  }
};

/** Closes the writer's connections; the next `withWriter` opens a new pool. */
export const stopWriterPool = async (): Promise<void> => {
  const closing = pool;
  pool = null;
  await closing?.end();
};
