import "./preload.js";
import { parseAllowedHosts } from "./sources/network.js";
import { fileURLToPath } from "url";
import path from "path";
import { z } from "zod";

// The one env schema for the whole service.
//
// Values are read from the real environment (and `.env` via preload). Nothing
// rewrites URLs per runtime context, so local and test runs set DATABASE_URL
// and REDIS_URL explicitly.

const DEV_PUBLIC_URL = "http://localhost:4201";

// packages/zeteo, whether this file runs from src/ (tsx) or dist/ (compiled).
const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DEFAULT_UI_DIST_PATH = path.resolve(PACKAGE_ROOT, "../zeteo-ui/dist");
const DEFAULT_MCP_CARD_PATH = path.resolve(
  PACKAGE_ROOT,
  "../zeteo-ui/dist-mcp/card.html"
);

const corsOrigins = z.string().transform((val) =>
  val === "*"
    ? ("*" as const)
    : val
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
);

/**
 * The environment as the schema reads it. An empty value is unset, so its
 * default applies: `FOO=` in a .env, or compose's `FOO: ${FOO}` with FOO
 * unset, must not coerce to 0 or "".
 */
const prepareEnv = (input: unknown): unknown => {
  if (typeof input !== "object" || input === null) return input;
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== "")
  );
};

/**
 * `id:base64key,id:base64key`, each key 32 bytes: every key that may still
 * verify a list cursor. The messages must not echo the values.
 */
const keyRing = z.string().transform((val, ctx) => {
  const keys = new Map<string, Buffer>();
  for (const entry of val
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [id, key] = entry.split(":");
    const bytes = Buffer.from(key ?? "", "base64");
    if (!id || !/^[a-z0-9-]{1,32}$/i.test(id) || bytes.length !== 32) {
      ctx.addIssue({
        code: "custom",
        message:
          "Each entry must be <id>:<base64 of 32 bytes>, the id 1 to 32 letters, digits or dashes",
      });
      return z.NEVER;
    }
    if (keys.has(id)) {
      ctx.addIssue({ code: "custom", message: `Duplicate key id ${id}` });
      return z.NEVER;
    }
    keys.set(id, bytes);
  }
  return keys;
});

/** Needed to reach tereo. */
const TEREO_CONNECTION = [
  "TEREO_URL",
  "TEREO_CLIENT_ID",
  "TEREO_CLIENT_SECRET",
  "REQUEST_HANDLER_KEY",
] as const;

/**
 * The 32-byte master key as base64url: 43 characters, no padding. The issue
 * message must not echo the value.
 */
const masterKey = z
  .string()
  .refine(
    (v) =>
      /^[A-Za-z0-9_-]{43}$/.test(v) &&
      Buffer.from(v, "base64url").toString("base64url") === v,
    {
      message:
        "ZETEO_MASTER_KEY must be base64url of exactly 32 bytes (43 characters)",
    }
  );

/**
 * The key `docker-compose.yml` and the Docker test stack use (32 bytes of
 * 0x07). It is public, so a production deploy must not run with it.
 */
const PUBLISHED_DEVELOPMENT_KEY = Buffer.alloc(32, 7).toString("base64url");

/** The comma-separated destinations sources may connect to; a bad entry stops the service with its own message. */
const allowedHosts = z
  .string()
  .default("")
  .transform((val, ctx) => {
    try {
      return parseAllowedHosts(val);
    } catch (err) {
      ctx.addIssue({ code: "custom", message: (err as Error).message });
      return z.NEVER;
    }
  });

/** A comma-separated list, entries trimmed and empty ones dropped; empty by default. */
const commaList = z
  .string()
  .default("")
  .transform((val) =>
    val
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );

/** Browser origins: scheme, host and optional port, nothing else. */
const originList = commaList.superRefine((origins, ctx) => {
  for (const origin of origins) {
    let url: URL | undefined;
    try {
      url = new URL(origin);
    } catch {
      url = undefined;
    }
    if (
      !url ||
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.origin !== origin.replace(/\/$/, "")
    ) {
      ctx.addIssue({
        code: "custom",
        message: `${JSON.stringify(origin)} is not an origin such as "https://app.example.com"`,
      });
    } else if (url.hostname.includes("*")) {
      // @tereo-io/mcp's originValidation refuses a wildcard host on a web
      // scheme at start; refuse it here as an env error instead.
      ctx.addIssue({
        code: "custom",
        message: `${JSON.stringify(origin)} has a wildcard host; list each origin, such as "https://app.example.com"`,
      });
    }
  }
});

/** An http(s) URL with no credentials, query string or fragment: safe to publish to browsers. Unparseable values pass; `.url()` reports those. */
const isBrowserSafeUrl = (v: string): boolean => {
  if (!URL.canParse(v)) return true;
  const url = new URL(v);
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  );
};

const BROWSER_URL_MESSAGE = (name: string) =>
  `${name} is published to browsers and must be an http(s) URL without credentials, query string or fragment`;

/** An integer setting within [min, max]: a duration, a count or a port. */
const int = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const EnvFields = z
  .object({
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    // `all` runs HTTP and background work in one process; `api` serves HTTP
    // only and `worker` runs the scheduled jobs only, so each scales alone.
    ROLE: z.enum(["all", "api", "worker"]).default("all"),
    PORT: int(1, 65535, 4201),
    // ROLE=worker serves no API; it answers /health/live and /health/ready on
    // this port instead.
    WORKER_HEALTH_PORT: int(0, 65535, 4202),
    // Externally reachable base URL of this service. Required in production.
    PUBLIC_URL: z.string().url().optional(),
    DATABASE_URL: z.string(),
    REDIS_URL: z.string(),
    // The most any Redis command may take, queued ones included, before it
    // fails; request paths bound their own commands tighter.
    REDIS_COMMAND_TIMEOUT_MS: int(100, 60000, 5000),
    // Postgres connections per process.
    // Days a query or export run is kept in `query_runs`; 0 keeps them all.
    QUERY_RUNS_RETENTION_DAYS: int(0, 3650, 90),
    DASHBOARD_CACHE_TTL_SECONDS: int(5, 3600, 60),
    DASHBOARD_RECORD_WINDOW_MINUTES: int(1, 1440, 60),
    DASHBOARD_MIN_REFRESH_SECONDS: int(10, 86400, 60),
    DASHBOARD_PARALLELISM: int(1, 20, 4),
    // Uploads: the read-only role's URL (unset, Uploads are off) and
    // the limits on an upload and on what one owner stores.
    UPLOADS_READER_URL: z.string().url().optional(),
    // Managed tables: the limited login that writes their rows (unset, they
    // are off), its pool and the most rows one insert may carry.
    MANAGED_WRITER_URL: z.string().url().optional(),
    MANAGED_WRITER_POOL_SIZE: int(1, 100, 10),
    MANAGED_MAX_INSERT_ROWS: int(1, 10000, 1000),
    UPLOAD_MAX_BYTES: int(1, Number.MAX_SAFE_INTEGER, 52_428_800),
    UPLOAD_MAX_ROWS: int(1, Number.MAX_SAFE_INTEGER, 1_000_000),
    UPLOAD_MAX_COLUMNS: int(1, Number.MAX_SAFE_INTEGER, 500),
    UPLOAD_QUOTA_BYTES: int(1, Number.MAX_SAFE_INTEGER, 1_073_741_824),
    // Uploads not yet confirmed (unexpired stagings) one user may hold, uploads
    // one user may have in flight at once (across replicas), and workbooks one
    // process reads at once (an xlsx is read whole into memory).
    UPLOAD_MAX_STAGINGS: int(1, 1000, 5),
    UPLOAD_MAX_IN_FLIGHT: int(1, 100, 2),
    UPLOAD_XLSX_CONCURRENCY: int(1, 100, 2),
    DB_POOL_MAX: int(1, 1000, 10),
    DB_POOL_MIN: int(0, 1000, 0),
    // How long a query waits for a free connection before it fails.
    DB_POOL_CONNECTION_TIMEOUT_MS: int(100, 600_000, 5000),
    // How long a transaction waits to start (a connection included), and how
    // long it may run. Either running out answers 503 temporarily_unavailable.
    DB_TRANSACTION_MAX_WAIT_MS: int(100, 600_000, 5000),
    DB_TRANSACTION_TIMEOUT_MS: int(100, 600_000, 10_000),
    // How long a statement in a mutation waits for a row or table lock before
    // the request answers 503. Below DB_TRANSACTION_TIMEOUT_MS, so a lock wait
    // ends as a lock timeout rather than an expired transaction.
    DB_LOCK_TIMEOUT_MS: int(100, 600_000, 5000),
    // The default `statement_timeout` of every connection in zeteo's own pool
    // (not the sources' pools, which follow each source's timeout). Known-long
    // work raises it with SET LOCAL; nothing turns it off.
    DB_STATEMENT_TIMEOUT_MS: int(100, 3_600_000, 30_000),
    // The tereo core this service is an app service of, and the credentials
    // its deploy was given.
    TEREO_URL: z.string().url().optional(),
    TEREO_CLIENT_ID: z.string().optional(),
    TEREO_CLIENT_SECRET: z.string().optional(),
    // The admin UI, served from this origin. UI_CLIENT_ID is the OAuth client
    // id of its login client in tereo (1 to 64 characters); unset, the UI is
    // not served. UI_TEREO_URL is the tereo origin the browser reaches
    // (defaults to TEREO_URL; must be https when PUBLIC_URL is https, since
    // a page served over https cannot call an http origin). UI_DIST_PATH is the build
    // to serve; a relative path resolves from packages/zeteo.
    UI_CLIENT_ID: z.string().min(1).max(64).optional(),
    UI_TEREO_URL: z
      .string()
      .url()
      .refine(isBrowserSafeUrl, {
        message: BROWSER_URL_MESSAGE("UI_TEREO_URL"),
      })
      .optional(),
    UI_DIST_PATH: z.string().optional(),
    // Wraps the per-source data keys that encrypt source settings. Required
    // outside tests. Generate: node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
    ZETEO_MASTER_KEY: masterKey.optional(),
    // Signs and verifies list cursors (used for nothing else): every key that
    // may still verify one, as `id:base64key,id:base64key`, 32 bytes each.
    // CURSOR_KEY_ID names the one that signs new cursors; rotate by adding a
    // key, pointing CURSOR_KEY_ID at it, and dropping the old one once its
    // cursors are no longer wanted. Required outside tests. Generate a key:
    // node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
    CURSOR_KEYS: keyRing.optional(),
    CURSOR_KEY_ID: z.string().min(1).optional(),
    // Encrypts what the SDK's request handler stores; 32 or more characters.
    REQUEST_HANDLER_KEY: z.string().min(32).optional(),
    // Switches on the hooks the integration tests need in the server's own
    // process: audit entries stay in the outbox instead of being sent to
    // tereo, calls to tereo inside a transaction throw, and a test can make
    // reading someone's reporting lines fail. Refused in production.
    TEST_HOOKS: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    // Where sources may connect: hostnames, `*.suffix`, IPs and CIDRs, comma
    // separated. Empty means no source can be added. Link-local, metadata,
    // unspecified and multicast addresses are refused whatever this says.
    SOURCE_ALLOWED_HOSTS: allowedHosts,
    // Express `trust proxy`: a hop count, a CIDR list, a named range, or
    // "true" / "false". "true" is refused in production, where it lets
    // clients choose their IP.
    TRUST_PROXY: z.string().default("false"),
    // Defaults to PUBLIC_URL's origin.
    CORS_ALLOWED_ORIGINS: corsOrigins.optional(),
    // How many queries and exports one user may run at once, across every
    // replica. Each source has its own limits as well.
    USER_QUERY_CONCURRENCY: int(1, 100, 5),
    USER_EXPORT_CONCURRENCY: int(1, 10, 1),
    // On SIGTERM, how long in-flight requests get before they are cut off.
    SHUTDOWN_TIMEOUT_SECONDS: int(1, 3600, 25),
    // OAuth client ids of the MCP connectors (one login client per AI, created
    // in tereo); tokens issued to any other client are refused at /mcp. Empty
    // turns MCP off: the endpoint is not served.
    MCP_ALLOWED_CLIENTS: commaList,
    // Browser origins allowed to call /mcp, compared by hostname. A request
    // from any other origin is refused; one without an Origin (an AI's
    // server) is not checked.
    MCP_ALLOWED_ORIGINS: originList,
    // Requests per second to /v1: per user after sign-in, per client address
    // before it (so it must not be below the per-user limit, or users behind
    // one address would meet it first). Counted in Redis, across every
    // replica. Health probes and the UI are not counted.
    RATE_LIMIT_PER_SECOND: int(1, 100_000, 100),
    RATE_LIMIT_PRE_AUTH_PER_SECOND: int(1, 100_000, 300),
    // MCP tool calls one user may make per minute, across every replica.
    MCP_RATE_LIMIT_PER_MINUTE: int(1, 10_000, 120),
    // The MCP preview card (zeteo-ui's build, dist-mcp/card.html), read once at
    // start; a relative path resolves from packages/zeteo. Missing: a warning,
    // and MCP serves no cards.
    MCP_CARD_PATH: z.string().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.DB_POOL_MIN > val.DB_POOL_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["DB_POOL_MIN"],
        message: "DB_POOL_MIN must not exceed DB_POOL_MAX",
      });
    }
    if (val.DB_LOCK_TIMEOUT_MS >= val.DB_TRANSACTION_TIMEOUT_MS) {
      ctx.addIssue({
        code: "custom",
        path: ["DB_LOCK_TIMEOUT_MS"],
        message: "DB_LOCK_TIMEOUT_MS must be below DB_TRANSACTION_TIMEOUT_MS",
      });
    }
    if (val.NODE_ENV !== "test" && !val.ZETEO_MASTER_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["ZETEO_MASTER_KEY"],
        message: "ZETEO_MASTER_KEY is required outside NODE_ENV=test",
      });
    }
    if (val.NODE_ENV !== "test") {
      if (!val.CURSOR_KEYS || val.CURSOR_KEYS.size === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["CURSOR_KEYS"],
          message: "CURSOR_KEYS is required outside NODE_ENV=test",
        });
      }
      if (!val.CURSOR_KEY_ID) {
        ctx.addIssue({
          code: "custom",
          path: ["CURSOR_KEY_ID"],
          message: "CURSOR_KEY_ID is required outside NODE_ENV=test",
        });
      }
    }
    if (val.CURSOR_KEYS && val.CURSOR_KEY_ID) {
      if (!val.CURSOR_KEYS.has(val.CURSOR_KEY_ID)) {
        ctx.addIssue({
          code: "custom",
          path: ["CURSOR_KEY_ID"],
          message: "CURSOR_KEY_ID must name a key in CURSOR_KEYS",
        });
      }
    }
    if (
      val.NODE_ENV === "production" &&
      val.ZETEO_MASTER_KEY === PUBLISHED_DEVELOPMENT_KEY
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["ZETEO_MASTER_KEY"],
        message:
          "ZETEO_MASTER_KEY is the published development key, refused in production: generate one of your own",
      });
    }
    if (val.NODE_ENV === "production" && val.TEST_HOOKS) {
      ctx.addIssue({
        code: "custom",
        path: ["TEST_HOOKS"],
        message: "TEST_HOOKS is refused in production",
      });
    }
    for (const name of TEREO_CONNECTION) {
      if (!val[name]) {
        ctx.addIssue({
          code: "custom",
          path: [name],
          message: `${name} is required`,
        });
      }
    }
    const uiTereoUrl = val.UI_TEREO_URL ?? val.TEREO_URL;
    if (val.UI_CLIENT_ID && !uiTereoUrl) {
      ctx.addIssue({
        code: "custom",
        path: ["UI_TEREO_URL"],
        message:
          "UI_TEREO_URL (or TEREO_URL) is required when UI_CLIENT_ID is set",
      });
    }
    if (
      val.UI_CLIENT_ID &&
      !val.UI_TEREO_URL &&
      val.TEREO_URL &&
      !isBrowserSafeUrl(val.TEREO_URL)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["TEREO_URL"],
        message: `${BROWSER_URL_MESSAGE("TEREO_URL")} while UI_TEREO_URL is unset: set UI_TEREO_URL`,
      });
    }
    if (
      (val.PUBLIC_URL ?? DEV_PUBLIC_URL).startsWith("https:") &&
      uiTereoUrl &&
      (val.UI_TEREO_URL || val.UI_CLIENT_ID) &&
      URL.canParse(uiTereoUrl) &&
      new URL(uiTereoUrl).protocol !== "https:"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["UI_TEREO_URL"],
        message:
          "UI_TEREO_URL must be https when PUBLIC_URL is https: a page served over https cannot call an http origin",
      });
    }
    if (val.RATE_LIMIT_PRE_AUTH_PER_SECOND < val.RATE_LIMIT_PER_SECOND) {
      ctx.addIssue({
        code: "custom",
        path: ["RATE_LIMIT_PRE_AUTH_PER_SECOND"],
        message:
          "RATE_LIMIT_PRE_AUTH_PER_SECOND must not be below RATE_LIMIT_PER_SECOND",
      });
    }
    if (val.NODE_ENV === "production") {
      if (!val.PUBLIC_URL) {
        ctx.addIssue({
          code: "custom",
          path: ["PUBLIC_URL"],
          message: "PUBLIC_URL is required in production",
        });
      }
      if (val.TRUST_PROXY === "true") {
        ctx.addIssue({
          code: "custom",
          path: ["TRUST_PROXY"],
          message:
            "TRUST_PROXY cannot be 'true' in production (it lets clients choose their IP): use a hop count, a CIDR list, 'loopback' or 'false'",
        });
      }
    }
  })
  .transform((raw) => {
    const publicUrl = (raw.PUBLIC_URL ?? DEV_PUBLIC_URL).replace(/\/+$/, "");
    return {
      ...raw,
      PUBLIC_URL: publicUrl,
      CORS_ALLOWED_ORIGINS: raw.CORS_ALLOWED_ORIGINS ?? [
        new URL(publicUrl).origin,
      ],
      UI_TEREO_URL: (raw.UI_TEREO_URL ?? raw.TEREO_URL)?.replace(/\/+$/, ""),
      UI_DIST_PATH: raw.UI_DIST_PATH
        ? path.resolve(PACKAGE_ROOT, raw.UI_DIST_PATH)
        : DEFAULT_UI_DIST_PATH,
      MCP_CARD_PATH: raw.MCP_CARD_PATH
        ? path.resolve(PACKAGE_ROOT, raw.MCP_CARD_PATH)
        : DEFAULT_MCP_CARD_PATH,
      SERVICE_NAME: "zeteo" as const,
    };
  });

export const EnvSchema = z.preprocess(prepareEnv, EnvFields);

export type Env = z.infer<typeof EnvFields>;

export const parseEnv = (input: unknown): Env => EnvSchema.parse(input) as Env;

export default parseEnv(process.env);
