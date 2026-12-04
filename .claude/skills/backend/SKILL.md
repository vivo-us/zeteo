---
name: backend
description: Backend patterns for zeteo, one Express/Prisma/Postgres service on Tereo. Use when creating or changing routes, controllers, Zod validation, error handling, db functions, Prisma models or migrations, permissions or audit events, transactions, env vars, logging, Redis, jobs, health and shutdown, source connections, or the Docker image.
paths:
  - packages/zeteo/src/**
  - packages/zeteo/prisma/**
  - packages/zeteo/openapi/**
---

# Backend Patterns

Zeteo is **one service** (`packages/zeteo`, port 4201) with **one Postgres database** (one schema per data
area, `sources`, `grants`, `principal_limits`, `runs`, `saved_queries`, `dashboards`, `uploads`,
`connections`, `calendar`, and `core` for the tereo outbox; no `public` schema) and Redis. Areas
(sources, grants, saved queries, dashboards, ...) share one Express app, one `db` object and one env
schema; nothing calls another area over HTTP. Sign-in, permissions and audit are **tereo's**,
reached through `@tereo-io/sdk` (MCP through `@tereo-io/mcp`). The `CLAUDE.md` Layout table lists
every folder; this skill is how to follow the conventions. Per-area notes are in
`packages/zeteo/docs/*.md`.

## Entry Files

- `src/preload.ts` is the first import of every entry point. `src/env.ts` is the one Zod env schema
  (`import env from "./env.js"`); never read `process.env` elsewhere. Document a new variable in
  `docs/configuration.md` and `.env.example`.
- `src/app.ts` (`createApp`) builds the app without listening: request id, `helmet` with the CSP,
  `cors({ origin: env.CORS_ALLOWED_ORIGINS })`, the MCP router behind Host and Origin checks (when
  on), the UI config, `routes`, the UI, a catch-all `NotFoundError`, then `errorHandler`.
- `src/index.ts` (`createAppServer`) reads `ROLE`: `all` (default: API and jobs in one process),
  `api` (HTTP only) or `worker` (`src/worker.ts`: the jobs only, answering the health probes on
  `WORKER_HEALTH_PORT`); `docs/deployment.md` has the table. It initialises the tereo client,
  starts the reaper (`getTereo().start()`), listens when it serves HTTP, and starts the two jobs in
  `src/jobs/` (`refreshSources.ts`, `runsHousekeeping.ts`) when it runs them. Jobs take a Redis
  lock, so any number of workers may run; keep role-specific code in these entry files. The
  OpenTelemetry SDK (`src/telemetry/register.ts`, loaded with `node --import`) starts only when an
  OTLP endpoint is set. On `SIGTERM`, `stop` drains requests
  (`drainRequests`: running exports first, then HTTP), stops the jobs, source pools, the Google
  handler and tereo, within `SHUTDOWN_TIMEOUT_SECONDS`.

## Validation

- Always Zod, in the folder's `schemas.ts`: `validateBody`, `validateParams`, `validateQuery`
  (`utils/validateReq.ts`). A failure throws `ValidationError`: 400 `invalid_request` with
  `issues`. Request bodies use `z.strictObject` so an unknown field is a 400.
- Ids are UUIDs: use `IdSchema` (`utils/idSchema.ts`, `z.guid()` lower-cased).
- Free-text request strings go through `noNul` (`utils/text.ts`).

## Errors and API Conventions

- Throw `AppError` subclasses from `utils/errors.ts`; never `res.status(400).json(...)`. The body is
  `{ error, error_description, ...details, request_id }`; `error` is a snake_case code. Common
  classes: `ValidationError` 400, `BadRequestError(code, msg)` 400, `UnauthorizedError` 401,
  `ForbiddenError` 403, `NotFoundError` 404, plus domain ones (`SourceArchivedError` 409,
  `QueryTimeoutError` 504, ...). `errorHandler` also maps database errors (`utils/prismaErrors.ts`)
  and logs 5xx at error; nothing from the database reaches a caller.
- A **new error code** goes in `docs/errors.md` and the operation's OpenAPI responses.
  `tests/conventions/errorCodes.unit.test.ts` checks that every code is shaped like one and maps to
  a status.
- An ungranted or nonexistent table, column or row is `not_found_or_not_accessible` or
  `not_found`; never reveal which.
- Lists are a `defineList` (`utils/cursor.ts`, with `filters.ts` and `listFilters.ts`; see
  `docs/lists.md`): `limit`, `cursor`, `sort`, `sortDir`, `filter[<field>]`, optional `includeTotal`;
  keyset order with `id` as tie-breaker; no offsets. They answer `{ data, hasMore, limit, nextCursor,
prevCursor }`. Cursors are signed (`CURSOR_KEYS`, `CURSOR_KEY_ID`) and a changed, foreign or
  re-parameterised one is `400 invalid_cursor`. `tests/conventions/listParameters.unit.test.ts` keeps
  the OpenAPI parameters in step.
- API fields (bodies, query parameters, error details, MCP inputs and outputs) are camelCase; the
  error body's `error_description` and `request_id`, error codes and enum values stay snake_case.
- Request ids: `utils/requestId.ts` keeps or makes `X-Request-Id`, puts it on every response, log
  line and error body.
- Rate limits: `middleware/rateLimit.ts` (`rateLimitPreAuth` per client address before `authenticate`,
  `rateLimitGeneral` per user after it, both mounted in `routes/v1/index.ts`; one-second Redis window,
  `RATE_LIMIT_PER_SECOND` / `RATE_LIMIT_PRE_AUTH_PER_SECOND`, `429 too_many_requests` with
  `Retry-After` and `X-RateLimit-*`, open when Redis is down, as tereo's `rateLimitGeneral`). MCP
  (`mcp/redis.ts`) and the principal search (`principals/searchRateLimit.ts`) keep their own. The
  test environment sets the limits to 100000 (`testEnv.ts`, `docker/test`).

## Authentication and Access

- `authenticate` (`middleware/auth.ts`) is mounted once on `/v1` (`routes` skill); controllers read
  `callerOf(req)` (`userId`, `organizationId`, `permissions`, `isServiceAccount`).
- `requirePermission(PERM)` on every protected route, with the constants in
  `definitions/tereoDeclaration.ts`: `zeteo.sources.read|write`, `zeteo.grants.read|write`,
  `zeteo.data.read`, `zeteo.exports.read`, `zeteo.runs.read`, `zeteo.mcp.read`,
  `zeteo.saved_queries.*`, `zeteo.dashboards.*`, `zeteo.uploads.write`, `zeteo.measures.write`,
  `zeteo.calendar.write`. The declaration (permissions, the `zeteo_admin`, `zeteo_user` and
  `zeteo_mcp_user` roles, audit event names) is written to `tereo-provisioning.json` by
  `npm run tereo:provisioning`; commit both. Nothing is created over HTTP.
- Zeteo is not organization-scoped: no permission is organization-assignable. What a caller may
  read is decided by grants (`grants/access.ts`, `grants/visibleCatalog.ts`), upload-source
  ownership (`uploads/ownership.ts`) and sharing, called from middleware or services, not
  re-implemented inline.
- MCP tools (`src/mcp/`) are each gated on `zeteo.mcp.read` plus the HTTP route's permission.

## Database Layer

- Prisma lives in `prisma/schema.prisma`, client generated to `prisma/generated/client`, exported
  by `utils/db/prisma.ts`. Table access **is** confined to `utils/db/`: `utils/db/<table>.ts` (gathered as `db.sources`,
  `db.grants`, ... in `utils/db/index.ts`) holds every Prisma call and every raw SQL statement, with an
  optional `tx?: Prisma.TransactionClient` on writes. Domain modules, services, middleware and controllers
  never import the client, call `$transaction` or write SQL (`tests/conventions/dbBoundary.unit.test.ts`, no
  allowlist). Put a query used in more than one place in
  `utils/db/`.
- Transactions open in controllers through `withTransaction` and services take `tx` (`outbox` skill); nothing outside `utils/db/` calls Prisma (`tests/conventions/dbBoundary.unit.test.ts`); nothing calls tereo, an HTTP API or Redis
  inside a transaction. Reading from a user's source (`sources/pools.ts`, `adapters/`) happens
  outside any transaction, and a user query on Postgres runs in `BEGIN TRANSACTION READ ONLY`.
- Raw SQL names the schema on every table: `"sources"."source_tables"`, `"core"."core_outbox"`.
- Pools: `DB_POOL_MAX`/`DB_POOL_MIN`, `DB_TRANSACTION_TIMEOUT_MS`, `DB_LOCK_TIMEOUT_MS` (`env.ts`);
  `DB_STATEMENT_TIMEOUT_MS` is the default `statement_timeout` of zeteo's own pool. An in-process
  cache needs a cap and an expiry (`utils/boundedCache.ts`).
- Identifiers in SQL sent to a source come only from catalogue rows; values are bound parameters.
  Whether zeteo may connect to a host is decided only in `sources/network.ts`.

## Prisma Conventions and Migrations

- Every model and enum carries `@@schema("<area>")` (the area of the `routes/v1/` folder that owns the table; `"core"` for the outbox).
  A move between schemas is a hand-written `ALTER TABLE ... SET SCHEMA` migration, never Prisma's drop and create. Ids are
  `String @id @default(uuid(7)) @db.Uuid`; camelCase fields with `@map("snake_case")`,
  `@@map("table_name")`.
- **Catalogue ids are stable**: grants reference table, column and relation ids; a refresh marks
  `missingSince` and never deletes or renumbers (`docs/catalog.md`). Sources are archived
  (`archivedAt`), not deleted, except upload sources, which have an explicit delete.
- Every mutation records the actor, a tereo user id (`SYSTEM_USER_ID`, `definitions/systemUser.ts`,
  for background work), in its audit entry.
- Migrations: `npm run db:migrate -- --name <name>` (`prisma migrate dev --create-only`), review
  the SQL, then `npm run db:migrate:deploy`. Raw SQL only for what Prisma cannot express (partial
  indexes, CHECK constraints).

## Runtime

- `utils/httpServer.ts` sets keep-alive and header timeouts above the load balancer's idle timeout.
- Redis is one module, `utils/redis.ts` (with `redisRetry.ts`, `redisTimeout.ts`): reconnect with
  backoff and every command timed out.
- Secrets in the database (source settings, the Google key) are sealed by `utils/crypto/envelope.ts`
  under `ZETEO_MASTER_KEY`; write-only through the API, never logged or returned.
- Many pods: jobs take a Redis lock per source (`SET ... NX EX`); schema-affecting work takes a
  Postgres advisory lock (`catalog/lock.ts`, `measures/lock.ts`, `uploads/`). Per-user query
  concurrency is Redis leases (`engine/limits.ts`). Results are cached only in Redis
  (`engine/resultCache.ts`); nothing another pod needs lives in memory.
- Retention: `runs.query_runs` is range-partitioned by month on `created_at` (raw SQL in its
  migration; the primary key is `(id, created_at)`). `jobs/runsHousekeeping.ts` creates the coming
  months' partitions, drops those older than `QUERY_RUNS_RETENTION_DAYS` and closes stale exports.
- Health: `GET /health/live` and `GET /health/ready` (root, public, no version). Neither checks
  Postgres or Redis, so an outage does not pull every replica from service; readiness turns `503
draining` while `drainRequests` runs (`utils/health.ts`). There is no `GET /health`. A new
  public path must stay clear of the UI's reserved paths (`ui/reserved.ts`).
- Logging: Pino, object first (`logger.info({ meta }, "msg")`), errors under `err`; `request_id` is
  added during a request.

## Outbound HTTP, Deployment

- Zeteo makes no third-party API calls through `@dianemo/core`; external integrations belong in
  dianemo-plugins. Google Sheets is read through the dianemo handler client (`src/google/`).
- `docker/Dockerfile` has `build`, `ui`, `runtime` and `migrate` stages on `node:26-alpine`. Two
  images are published: `ghcr.io/vivo-us/zeteo` (`runtime`, no Prisma CLI) and
  `ghcr.io/vivo-us/zeteo-migrate` (`migrate`, runs `./migrate.sh` once per deploy). Its
  `HEALTHCHECK` is role-aware and asks `/health/ready`. `docker-compose.yml` runs `migrate` then
  zeteo.
- `charts/zeteo` is the Helm chart (separate `api` and `worker` Deployments, a migration hook Job,
  PodDisruptionBudgets), released at the image's version; CI runs `helm lint --strict` and renders
  each `charts/zeteo/ci/*-values.yaml`. Change the chart with any change to roles, probes,
  environment variables or images, and see `docs/deployment.md`.

## Adding a Resource

Declaration (permission, audit events; `npm run tereo:provisioning`) -> Prisma model and
migration -> `src/<area>/service.ts` taking `tx` -> route folders (`routes` skill) -> OpenAPI
(`npm run openapi:build`, commit the bundle) -> tests mirroring `src/` -> `docs/<area>.md`. A change
to `zeteo` needs a version plan (`npm run version-plan`).

## DO

- Validate every input with `validateBody/Params/Query`; throw error classes for every failure
- `requirePermission()` on every protected route; open the transaction in the controller with `withTransaction` and audit every mutation in it
- `.js` on every relative import, directory imports included (`./health/index.js`)
- Run `npm run format && npm run sort-imports && npm run lint && npm run check` before committing

## DON'T

- Never `res.status(400).json(...)`; throw
- Never call tereo or any network service inside a transaction
- Never read `process.env` outside `env.ts`; never write raw SQL without the schema prefix
- Never use `any`: `unknown` and narrow
- Never put database error text, secrets or an ungranted name's cause in a response or log
- Never use `git stash` here (shared across worktrees)

Related skills: `routes`, `outbox`.

## Retries and concurrent edits

`Idempotency-Key` on `POST`s (Redis, 24 h) and `ETag`/`If-Match` on resources are in `middleware/idempotency.ts`, `conditional.ts` and `versions.ts`; see `docs/concurrency.md`. A new resource whose `GET` shows fields that change without an edit adds a version function in `versions.ts`. A service or MCP tool that updates directly sends neither header.
