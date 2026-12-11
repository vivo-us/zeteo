import { settingsFromUrl } from "../sources/connect.js";
import { assertManagedOn } from "./writerRole.js";
import { logger } from "../utils/logger.js";
import env from "../env.js";
import pg from "pg";

const CONNECT_TIMEOUT_MS = 5000;
const QUERY_TIMEOUT_MS = 30_000;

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
 * committed when `fn` returns, rolled back when it throws. Throws
 * `ManagedTablesNotConfiguredError` when managed tables are off.
 */
export const withWriter = async <T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> => {
  assertManagedOn();
  pool ??= openPool();
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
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
