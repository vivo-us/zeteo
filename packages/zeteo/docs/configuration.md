# Configuration

Zeteo reads its configuration from environment variables, validated at start by one schema
(`src/env.ts`); a bad value stops the service with a message naming it. `.env` is read through
`src/preload.ts` for local runs, and [`.env.example`](../.env.example) is a commented starting
point. An empty value counts as unset, so its default applies.

"Required" below means the service refuses to start without it. Nothing rewrites URLs per runtime:
local and test runs set `DATABASE_URL` and `REDIS_URL` themselves.

## Service

| Variable                   | Default                                          | Meaning                                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`                 | `development`                                    | `development`, `production` or `test`. The image sets `production`: JSON logs and the checks on `PUBLIC_URL`, `TRUST_PROXY`, the master key and `TEST_HOOKS`                                                 |
| `LOG_LEVEL`                | `info`                                           | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`                                                                                                                                               |
| `ROLE`                     | `all`                                            | `all` (HTTP and the scheduled jobs in one process), `api` (HTTP only) or `worker` (the scheduled jobs only: catalogue refresh, Sheets sync, runs housekeeping). The Helm chart runs `api` and `worker` apart |
| `PORT`                     | `4201`                                           | 1 to 65535                                                                                                                                                                                                   |
| `WORKER_HEALTH_PORT`       | `4202`                                           | 0 to 65535. A `worker` serves no API; it answers `/health/live` and `/health/ready` on this port                                                                                                             |
| `PUBLIC_URL`               | `http://localhost:4201` (required in production) | The externally reachable base URL; trailing slashes are dropped. `/mcp` accepts only its host                                                                                                                |
| `TRUST_PROXY`              | `false`                                          | Express `trust proxy`: a hop count, a CIDR list, a named range such as `loopback`, `true` or `false`. `true` is refused in production                                                                        |
| `CORS_ALLOWED_ORIGINS`     | `PUBLIC_URL`'s origin                            | Comma-separated origins, or `*`                                                                                                                                                                              |
| `SHUTDOWN_TIMEOUT_SECONDS` | `25`                                             | 1 to 3600. How long in-flight requests get after `SIGTERM` before they are cut off                                                                                                                           |

## Database and Redis

| Variable                        | Default  | Meaning                                                                                                                                                                                                                                               |
| ------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | required | Zeteo's Postgres (one schema per data area, and `core`)                                                                                                                                                                                               |
| `REDIS_URL`                     | required | Redis: concurrency leases, rate limits, caches and the per-source locks                                                                                                                                                                               |
| `REDIS_COMMAND_TIMEOUT_MS`      | `5000`   | 100 to 60000. The longest any Redis command may take, one queued while Redis reconnects included, before it fails. Commands on a request's path give up sooner, after a second                                                                        |
| `DB_POOL_MAX`                   | `10`     | 1 to 1000. Postgres connections per process                                                                                                                                                                                                           |
| `DB_POOL_MIN`                   | `0`      | 0 to 1000; not above `DB_POOL_MAX`                                                                                                                                                                                                                    |
| `DB_POOL_CONNECTION_TIMEOUT_MS` | `5000`   | 100 to 600000. How long a query waits for a free connection                                                                                                                                                                                           |
| `DB_TRANSACTION_MAX_WAIT_MS`    | `5000`   | 100 to 600000. How long a transaction waits to start                                                                                                                                                                                                  |
| `DB_TRANSACTION_TIMEOUT_MS`     | `10000`  | 100 to 600000. How long a transaction may run. Either running out answers `503 temporarily_unavailable`                                                                                                                                               |
| `DB_LOCK_TIMEOUT_MS`            | `5000`   | 100 to 600000; must be below `DB_TRANSACTION_TIMEOUT_MS`. How long a statement waits for a lock                                                                                                                                                       |
| `DB_STATEMENT_TIMEOUT_MS`       | `30000`  | 100 to 3600000. The default `statement_timeout` of every connection in Zeteo's own pool (not the sources' pools, which follow each source's timeout). A catalogue refresh and an upload swap raise it for their own transaction; nothing turns it off |

## Tereo and keys

| Variable              | Default                          | Meaning                                                                                                                                                                                                                                                                              |
| --------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TEREO_URL`           | required                         | The Tereo core this service is an app service of                                                                                                                                                                                                                                     |
| `TEREO_CLIENT_ID`     | required                         | The service's client id in Tereo                                                                                                                                                                                                                                                     |
| `TEREO_CLIENT_SECRET` | required                         | Its client secret                                                                                                                                                                                                                                                                    |
| `REQUEST_HANDLER_KEY` | required                         | 32 or more characters; encrypts what the SDK's request handler stores                                                                                                                                                                                                                |
| `TEST_HOOKS`          | `false`                          | `true` or `false`. For the integration tests' server only: audit entries stay in the outbox instead of going to Tereo, a call to Tereo inside a transaction throws, and a test can make reading someone's reporting lines fail. Refused in production                                |
| `CURSOR_KEYS`         | required outside `NODE_ENV=test` | The keys that sign and verify list cursors ([lists.md](lists.md)), as `id:base64key` pairs of 32 bytes separated by commas. Every key that may still verify a cursor stays here. Generate one: `node -e "console.log('k1:' + require('crypto').randomBytes(32).toString('base64'))"` |
| `CURSOR_KEY_ID`       | required outside `NODE_ENV=test` | The id of the key in `CURSOR_KEYS` that signs new cursors; must name one. Rotate by adding a key, pointing this at it, and dropping the old key once its cursors are no longer wanted                                                                                                |
| `ZETEO_MASTER_KEY`    | required outside `NODE_ENV=test` | Exactly 32 random bytes as base64url (43 characters). Wraps the keys that seal each source's settings; keep it, as sources sealed under a lost key cannot be read. The published development key is refused in production                                                            |

## Rate limits

Every `/v1` request counts against a one-second window kept in Redis, so every replica enforces
the same budget. One past the limit is `429 too_many_requests` with `Retry-After` (seconds); every
answer carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`. If Redis is
not ready, fails or does not answer within a second, the request is let through (a warning is
logged): an outage of Redis does not take the API down. `/health`, `/mcp` (which has
`MCP_RATE_LIMIT_PER_MINUTE`) and the admin UI's files are not counted, and the people and groups
search keeps its own 60 a minute.

| Variable                         | Default | Meaning                                                                                                                                                                                                                |
| -------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RATE_LIMIT_PER_SECOND`          | `100`   | 1 to 100000. Requests per second one user (or service account) may make, counted after sign-in                                                                                                                         |
| `RATE_LIMIT_PRE_AUTH_PER_SECOND` | `300`   | 1 to 100000, and not below `RATE_LIMIT_PER_SECOND`. Requests per second one client address may make, counted before the token is checked. Set `TRUST_PROXY` behind a proxy, or every client shares the proxy's address |

## Sources and querying

| Variable                    | Default | Meaning                                                                                                                                                                                                                          |
| --------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOURCE_ALLOWED_HOSTS`      | empty   | Where sources may connect, comma-separated: hostnames, `*.suffix`, IPs and CIDRs. Empty means no source can be added. Link-local (including cloud metadata), unspecified and multicast addresses are refused whatever this lists |
| `USER_QUERY_CONCURRENCY`    | `5`     | 1 to 100. Queries one user may run at once across every replica; a user or group with its own `/v1/principal-limits` is held to those, and each source has its own limits too                                                    |
| `USER_EXPORT_CONCURRENCY`   | `1`     | 1 to 10. The same for exports                                                                                                                                                                                                    |
| `QUERY_RUNS_RETENTION_DAYS` | `90`    | 0 to 3650. Days a run is kept in `query_runs`, at least: a month's partition is dropped once the whole month is this old, so a run may stay up to a month longer; 0 keeps them all                                               |

## Dashboards

| Variable                          | Default | Meaning                                                                |
| --------------------------------- | ------- | ---------------------------------------------------------------------- |
| `DASHBOARD_CACHE_TTL_SECONDS`     | `60`    | 5 to 3600. How long a panel's result is cached in Redis                |
| `DASHBOARD_RECORD_WINDOW_MINUTES` | `60`    | 1 to 1440. Runs of one query by one viewer within it are recorded once |
| `DASHBOARD_MIN_REFRESH_SECONDS`   | `60`    | 10 to 86400. The shortest auto-refresh a dashboard may set             |
| `DASHBOARD_PARALLELISM`           | `4`     | 1 to 20. Panels loaded at once for one viewer                          |

## MCP

| Variable                    | Default                          | Meaning                                                                                                                                                                  |
| --------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `MCP_ALLOWED_CLIENTS`       | empty                            | Comma-separated OAuth client ids of the AI connectors; tokens issued to any other are refused. Empty turns MCP off and `/mcp` is not served                              |
| `MCP_ALLOWED_ORIGINS`       | empty                            | Comma-separated browser origins (`https://app.example.com`, no wildcard host) allowed to call `/mcp`, compared by hostname. Requests without an `Origin` are not checked |
| `MCP_RATE_LIMIT_PER_MINUTE` | `120`                            | 1 to 10000. Tool calls per user per minute across every replica                                                                                                          |
| `MCP_CARD_PATH`             | `../zeteo-ui/dist-mcp/card.html` | The MCP preview card, read once at start; a relative path resolves from `packages/zeteo`. When missing, a warning is logged and no cards are served                      |

## Admin UI

| Variable       | Default            | Meaning                                                                                                                                                                                                   |
| -------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UI_CLIENT_ID` | unset              | 1 to 64 characters: the OAuth client id of the UI's login client in Tereo. Unset, the UI is not served and `/v1/ui-config` answers 404                                                                    |
| `UI_TEREO_URL` | `TEREO_URL`        | The Tereo origin the browser calls, published at `/v1/ui-config`: an http(s) URL with no credentials, query or fragment, https when `PUBLIC_URL` is. Required with `UI_CLIENT_ID` if `TEREO_URL` is unset |
| `UI_DIST_PATH` | `../zeteo-ui/dist` | The UI build to serve; a relative path resolves from `packages/zeteo`                                                                                                                                     |

See [admin-ui.md](admin-ui.md).

## Uploads

Uploads are on when `UPLOADS_READER_URL` is set ([uploads.md](uploads.md)).

| Variable                  | Default      | Meaning                                                                                                                                |
| ------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `UPLOADS_READER_URL`      | unset        | The connection URL of a read-only role that can only `SELECT` from the `zu_*` schemas, on Zeteo's own database. Unset, Uploads are off |
| `UPLOAD_MAX_BYTES`        | `52428800`   | Bytes per file                                                                                                                         |
| `UPLOAD_MAX_ROWS`         | `1000000`    | Rows per table                                                                                                                         |
| `UPLOAD_MAX_COLUMNS`      | `500`        | Columns per table                                                                                                                      |
| `UPLOAD_QUOTA_BYTES`      | `1073741824` | Bytes one owner may store                                                                                                              |
| `UPLOAD_MAX_STAGINGS`     | `5`          | 1 to 1000. Unconfirmed uploads one user may hold                                                                                       |
| `UPLOAD_MAX_IN_FLIGHT`    | `2`          | 1 to 100. Uploads one user may have in flight at once, across replicas                                                                 |
| `UPLOAD_XLSX_CONCURRENCY` | `2`          | 1 to 100. Workbooks one process reads at once (an xlsx is read whole into memory)                                                      |

## Managed tables

Managed tables are on when `MANAGED_WRITER_URL` and `UPLOADS_READER_URL` are both set
([managed-tables.md](managed-tables.md)); with the writer URL alone, start-up logs a warning and they stay off.

| Variable                   | Default | Meaning                                                                                                               |
| -------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------- |
| `MANAGED_WRITER_URL`       | unset   | The connection URL of the limited role that writes managed tables' rows, on Zeteo's own database. Unset, they are off |
| `MANAGED_WRITER_POOL_SIZE` | `10`    | 1 to 100. Writer connections per process                                                                              |
| `MANAGED_MAX_INSERT_ROWS`  | `1000`  | 1 to 10000. Rows one insert request may carry                                                                         |

## Telemetry

OpenTelemetry traces are exported over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, with the
standard `OTEL_*` variables ([deployment.md](deployment.md)); they are read by the OpenTelemetry
SDK, not by `src/env.ts`.

## Tests only

The test suite also reads `TEST_DATABASE_URL`, `TEST_REDIS_URL`, `TEST_MSSQL_URL` and `TEST_PORT`
(see [the suite's README](../src/tests/README.md)). They never apply to a running service.
