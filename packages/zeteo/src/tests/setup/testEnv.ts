import { readFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { parse } from "dotenv";
import path from "path";

/** A fixed key for tests only: 32 bytes of 0x07, base64url. */
export const TEST_MASTER_KEY = Buffer.alloc(32, 7).toString("base64url");

/**
 * Fixed cursor-signing keys for tests (32 bytes of 0x0b and 0x0c): two, so a
 * rotation can be tested, and `t1` signs. Set after `.env`, so a developer's
 * own keys never matter. `docker/test` uses the same ones.
 */
export const TEST_CURSOR_KEYS = `t1:${Buffer.alloc(32, 11).toString("base64")},t2:${Buffer.alloc(32, 12).toString("base64")}`;
export const TEST_CURSOR_KEY_ID = "t1";

/**
 * What the test Tereo (docker/test/tereo) is provisioned with: its setup
 * token and the secret of zeteo's own client, from `fixtures/tereo-test.env`.
 */
export const TEREO_TEST_ENV: Record<string, string> = parse(
  readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../fixtures/tereo-test.env"
    ),
    "utf-8"
  )
);

/** Where the test Tereo listens for a local run: `docker/test/tereo`'s published port. */
export const DEFAULT_TEREO_PORT = "4231";

/** The environment that points zeteo at the test Tereo (`TEREO_URL` when it is not the local one). */
export const tereoConnection = (
  env: Record<string, string | undefined> = process.env
): Record<string, string> => ({
  TEREO_URL:
    env.TEREO_URL ??
    `http://127.0.0.1:${env.TEST_TEREO_PORT ?? DEFAULT_TEREO_PORT}`,
  TEREO_CLIENT_ID: "zeteo",
  TEREO_CLIENT_SECRET: TEREO_TEST_ENV.TEREO_CLIENT_SECRET,
  // Tests only: 40 characters.
  REQUEST_HANDLER_KEY: "zeteo-test-request-handler-key-0123456789",
  TEST_HOOKS: "true",
});

/** The MCP connector client the test environment allows. */
export const TEST_MCP_CLIENT = "zeteo-test-connector";
/** The one browser origin the test environment lets call the MCP endpoint. */
export const TEST_MCP_ORIGIN = "https://connector.example.com";
/** The MCP preview card the shared server serves, from packages/zeteo. */
export const TEST_MCP_CARD_PATH = "src/tests/fixtures/mcp-card/card.html";

/** The test database's uploads reader role; `globalSetup` creates it. */
export const TEST_UPLOADS_READER = {
  user: "zeteo_uploads_reader",
  password: "zeteo-uploads-reader-test-only",
};

/** `databaseUrl` signed in as the uploads reader role instead. */
export const readerUrlFor = (databaseUrl: string): string => {
  const url = new URL(databaseUrl);
  url.username = TEST_UPLOADS_READER.user;
  url.password = TEST_UPLOADS_READER.password;
  return url.toString();
};

/** The test database's managed writer role; `globalSetup` creates it. */
export const TEST_MANAGED_WRITER = {
  user: "zeteo_managed_writer",
  password: "zeteo-managed-writer-test-only",
};

/** `databaseUrl` signed in as the managed writer role instead. */
export const writerUrlFor = (databaseUrl: string): string => {
  const url = new URL(databaseUrl);
  url.username = TEST_MANAGED_WRITER.user;
  url.password = TEST_MANAGED_WRITER.password;
  return url.toString();
};

/** Loopback only: integration tests connect to a fixture database on localhost. */
const TEST_SOURCE_ALLOWED_HOSTS = "127.0.0.0/8,::1/128,localhost";

/** The environment of the `unit` project: unreachable database and Redis, so a unit test that reaches for either fails at once. */
export function loadUnitTestEnv(): Record<string, string> {
  return {
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    // utils/logger.ts, which route schemas reach through utils/errors.ts,
    // throws at import without it; in the server, preload sets it to the
    // constant "zeteo".
    SERVICE_NAME: "zeteo",
    // Nothing listens on port 1: a unit test that reaches for the database
    // or Redis fails at once instead of touching a real one.
    DATABASE_URL: "postgresql://unit:unit@127.0.0.1:1/unit",
    REDIS_URL: "redis://127.0.0.1:1",
    PUBLIC_URL: "http://localhost:4201",
    // Nothing listens there either: a unit test that reaches tereo fails at once.
    TEREO_URL: "http://127.0.0.1:1",
    TEREO_CLIENT_ID: "zeteo",
    TEREO_CLIENT_SECRET: "unit-test-secret",
    REQUEST_HANDLER_KEY: "zeteo-test-request-handler-key-0123456789",
    TEST_HOOKS: "true",
    ZETEO_MASTER_KEY: TEST_MASTER_KEY,
    CURSOR_KEYS: TEST_CURSOR_KEYS,
    CURSOR_KEY_ID: TEST_CURSOR_KEY_ID,
    SOURCE_ALLOWED_HOSTS: TEST_SOURCE_ALLOWED_HOSTS,
  };
}

/**
 * The test environment: `.env`, pointed at a separate database and Redis db
 * so tests never touch dev data. `globalSetup` migrates the database, then
 * starts one server on 4201 that every test file talks to.
 *
 * `TEST_DATABASE_URL` / `TEST_REDIS_URL`, from the shell or `.env`, override
 * the derived URLs, and `TEST_PORT` the server's port, so suites in two
 * worktrees can run side by side. In Docker (DOCKER_TEST=true) the container
 * environment is used as-is.
 */
export function loadTestEnv(): Record<string, string> {
  if (process.env.DOCKER_TEST === "true") {
    return {
      ...tereoConnection(),
      ...(Object.fromEntries(
        Object.entries(process.env).filter(([, v]) => v !== undefined)
      ) as Record<string, string>),
    };
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const envPath = path.resolve(here, "../../../.env");
  if (!existsSync(envPath)) {
    throw new Error(
      `.env not found at ${envPath} — copy .env.example and fill it in`
    );
  }
  const env = parse(readFileSync(envPath, "utf-8"));
  const db = new URL(env.DATABASE_URL);
  db.pathname = `${db.pathname}_test`;
  const redis = new URL(env.REDIS_URL);
  redis.pathname = "/1";
  const port = process.env.TEST_PORT ?? env.TEST_PORT ?? "4201";
  const databaseUrl =
    process.env.TEST_DATABASE_URL ?? env.TEST_DATABASE_URL ?? db.toString();
  return {
    ...env,
    PORT: port,
    PUBLIC_URL: `http://localhost:${port}`,
    DATABASE_URL: databaseUrl,
    // The test database's reader, never `.env`'s, which names the dev one.
    UPLOADS_READER_URL: readerUrlFor(databaseUrl),
    MANAGED_WRITER_URL: writerUrlFor(databaseUrl),
    // Tests stage many files per user within the hour; the cap's own tests
    // lower it.
    UPLOAD_MAX_STAGINGS: "1000",
    REDIS_URL:
      process.env.TEST_REDIS_URL ?? env.TEST_REDIS_URL ?? redis.toString(),
    // The SQL Server of the Azure SQL tests: docker-compose.yml's `mssql`.
    TEST_MSSQL_URL:
      process.env.TEST_MSSQL_URL ??
      env.TEST_MSSQL_URL ??
      "mssql://sa:Zeteo-test-1@localhost:1463",
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    ...tereoConnection(),
    ZETEO_MASTER_KEY: TEST_MASTER_KEY,
    CURSOR_KEYS: TEST_CURSOR_KEYS,
    CURSOR_KEY_ID: TEST_CURSOR_KEY_ID,
    SOURCE_ALLOWED_HOSTS: TEST_SOURCE_ALLOWED_HOSTS,
    // The shared server serves MCP; its PUBLIC_URL above is the Host the
    // endpoint accepts.
    MCP_ALLOWED_CLIENTS: TEST_MCP_CLIENT,
    // Limits no suite reaches; the limiter's own tests build their own.
    RATE_LIMIT_PER_SECOND: "100000",
    RATE_LIMIT_PRE_AUTH_PER_SECOND: "100000",
    MCP_ALLOWED_ORIGINS: TEST_MCP_ORIGIN,
    // A fixed card, so the tools the shared server lists do not depend on
    // whether zeteo-ui has been built.
    MCP_CARD_PATH: TEST_MCP_CARD_PATH,
  };
}
