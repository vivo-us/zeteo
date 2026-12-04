---
name: backend
description: Backend patterns for this service — one Express/Prisma/Postgres service on Tereo. Use when creating or changing routes, controllers, Zod validation, error handling, db functions, Prisma models or migrations, permissions or event types, transactions, env vars, logging, outbound HTTP, Redis, caches, jobs, websockets, health and shutdown, or the Docker image.
paths:
  - packages/zeteo/src/**
  - packages/zeteo/prisma/**
  - packages/zeteo/openapi/**
---

# Backend Patterns

A VIVO service is **one service** (`packages/zeteo`) with **one Postgres database**, a schema per
area and no `public` schema. An area is one top-level folder under `routes/v1/`; the tables its
routes own live in its schema. Areas share one Express app, one `db` object and one env schema;
nothing calls another area over HTTP. Sign-in, permissions, audit, webhooks, files and
notifications are **Tereo's**, reached through `@tereo-io/sdk`. Outbound HTTP to third-party APIs
goes through `@dianemo/core`. The rules are standards section 5; this skill is how to follow them.

**Worked example**: the service template in the
[VIVO coding standards](https://github.com/vivo-us/vivo-coding-standards) repository,
`templates/service/packages/exampleo/`. Every file named below exists there; read it before writing
your own. Paths below are relative to `packages/zeteo/`.

`packages/zeteo` serves on port 4201 (a `ROLE=worker` process answers its probes on
`WORKER_HEALTH_PORT`, 4202). Its Postgres schemas are one per data area, `sources`, `grants`,
`principal_limits`, `runs`, `saved_queries`, `dashboards`, `uploads`, `connections` and `calendar`,
and `core` for the Tereo outbox; `<area>` below means one of these. Its areas are the folders under
`routes/v1/` (`sources`, `grants`, `identity-keys`, `principal-limits`, `catalog`, `query`, `export`,
`runs`, `saved-queries`, `dashboards`, `saved-panels`, `uploads`, `connections`, `calendar`,
`principals`, `me`), with their domain modules in `src/<area>/`; the MCP server is `src/mcp/`. The
`CLAUDE.md` Layout table lists every folder.

<!-- project: Zeteo's code differs from the layout below: domain modules live in `src/<area>/`
(`service.ts` taking `tx`) and controllers call them; `middleware/auth.ts` exports `authenticate`
(not `requireAuth`); `utils/crypto/envelope.ts` replaces `encryption.ts`; `sources/network.ts`
replaces `ssrfGuard.ts`; `utils/invalidation.ts` replaces `cacheBroadcast.ts`; the partition
upkeep is in `jobs/runsHousekeeping.ts`; there is no `websocket/`, `realtime.ts` or `lifecycle.ts`. Entry files: `app.ts` (`createApp`) runs request id,
`helmet` with the CSP, `cors({ origin: env.CORS_ALLOWED_ORIGINS })`, `uriLength`, the MCP router
behind Host and Origin checks (when on), `routes` (with the public `GET /v1/ui-config` mounted
before `authenticate`), `uiRouter()`, the catch-all
`NotFoundError`, then `errorHandler`. `index.ts` (`createAppServer`) on `SIGTERM` runs
`drainRequests` (running exports first, then HTTP), stops the jobs, source pools, the Google
handler and Tereo, within `SHUTDOWN_TIMEOUT_SECONDS`; `docs/deployment.md` has the role table. -->

<!-- project: Zeteo's own validation helpers: ids use `IdSchema` (`utils/idSchema.ts`, `z.guid()`
lower-cased) and free-text request strings go through `noNul` (`utils/text.ts`). -->

## Package Layout

```
packages/zeteo/
├── prisma/schema.prisma        # The one schema; client generated to prisma/generated/client
├── openapi/                    # One spec for the service (`openapi` skill)
├── docs/                       # <area>.md, configuration.md, errors.md (`docs` skill)
├── tereo-provisioning.json     # Generated from src/definitions/; commit both
└── src/
    ├── preload.ts              # Loads .env; the FIRST import of every entry point
    ├── env.ts                  # The one Zod env schema; `import env from "./env.js"`
    ├── app.ts / worker.ts / index.ts   # Express app, background work, entry (ROLE=all|api|worker)
    ├── telemetry/              # OpenTelemetry, loaded with node --import
    ├── definitions/            # The Tereo declaration: PERMISSIONS, roles, event types
    ├── middleware/             # auth.ts (requireAuth, requirePermission, callerOf), rateLimit, idempotency, uriLength
    ├── routes/                 # Mirrors the URL (`routes` skill)
    ├── websocket/              # socket.io on /ws: handshake auth, rooms, caps, re-checks
    ├── jobs/                   # Worker jobs, scheduled in worker.ts
    ├── utils/
    │   ├── db/<table>.ts       # Prisma calls, one file per table; db/index.ts = the one `db`
    │   ├── errors.ts  prismaErrors.ts  validateReq.ts  requestId.ts  logger.ts
    │   ├── transaction.ts  outbox.ts  tereo.ts  realtime.ts   # `outbox` skill
    │   ├── redis.ts  httpServer.ts  health.ts  lifecycle.ts
    │   └── cursor.ts  etag.ts  encryption.ts  ssrfGuard.ts  boundedCache.ts  cacheBroadcast.ts  partitions.ts
    └── tests/                  # Mirrors src/ (`test` skill)
```

## Entry Files and `ROLE` (5.1)

- `preload.ts` is the first import of `index.ts`, the CLI, scripts and the tests' setup.
- `app.ts` builds the Express app without listening. Order: `trust proxy` → `requestId` →
  `uriLength` → `helmet()` → `cors({ origin: env.CORS_ORIGINS })` → `routes` → catch-all
  `NotFoundError` → `errorHandler` (`templates/service/packages/exampleo/src/app.ts`).
- `index.ts` starts by `ROLE`: `api` serves HTTP and sockets, `worker` runs jobs and answers
  `/health/live` and `/health/ready` on `WORKER_HEALTH_PORT`, `all` does both. One image runs all
  three. A service with no background work yet still has `worker.ts`.

## Validation

- Always Zod, from `schemas.ts`: `validateBody(schema, req)`, `validateParams`, `validateQuery`
  (`utils/validateReq.ts`). They throw `ValidationError`: 400 `invalid_request` with
  `issues: [{ path, message }]`, one per failed field.
- Request bodies are `z.strictObject` so an unknown field is a 400, not silently dropped.
- Ids are UUIDv7: param schemas use `z.guid()` (`z.uuid()` refuses ids outside RFC 9562's variants).
- Query flags parse booleans with `z.enum(["true","false"]).transform(v => v === "true")`, never
  `z.coerce.boolean()` (which reads `"false"` as true).

## API Conventions (5.15)

- **Errors**: throw the classes in `utils/errors.ts`, never `res.status(…).json(…)`. The body is
  `{ error, error_description, issues?, request_id }`; `error` is a snake_case code clients branch
  on. Classes: `ValidationError` 400 · `BadRequestError(code, msg)` 400 · `UnauthorizedError` 401 ·
  `ForbiddenError` 403 · `NotFoundError` 404 · `ConflictError(msg, code?)` 409 ·
  `PreconditionFailedError` 412 · `PayloadTooLargeError` 413 · `UriTooLongError` 414 ·
  `TooManyRequestsError` 429 · `QueryTimeoutError` / `ServiceUnavailableError` 503.
- A **new error code** goes in `docs/errors.md` and the operation's OpenAPI responses;
  `tests/conventions/errorCodes.unit.test.ts` fails on a code missing from `errors.md`.
- **404 hides what the caller may not see**: a row in another organization is `not_found`.
- `errorHandler` maps body-parser errors (413 for an over-limit body), then database errors
  through `utils/prismaErrors.ts` (unique violation → 409, missing row → 404, statement timeout →
  503 `query_timeout`, Postgres unreachable → 503 `temporarily_unavailable`), then a Redis command
  that got no answer (503 `temporarily_unavailable`); anything else is a 500 `server_error` that
  leaks nothing.
- **Pagination** is by cursor (standards 5.15), through `utils/cursor.ts`. Declare a list once with
  `defineList({ sortFields, defaultSort, filters })` (sort name → Prisma field; filter name →
  operators and value schema). Its `schema(extra)` is the endpoint's query schema (`limit` 1–200,
  default 50; `cursor`; `sort`; `sortDir`; the `filter[…]` keys, parsed by `utils/filters.ts` into
  `filterWhere`; and `extra`, the endpoint's own parameters such as `includeArchived`); hand its
  `window(req, query)` to the `db` function (keyset `where`, `orderBy` with `id` ascending as the
  tie-breaker, `take: limit + 1`), with the organization filter spread last; answer
  `page(req, query, rows, format, total)`: `{ data, hasMore, limit, nextCursor, prevCursor }`,
  plus `total` when asked. A `prevCursor` is read in reverse order and `page` puts the rows back.
  A list offers `includeTotal` with `defineList({ …, total: true })`; the controller runs the `db`
  count over the window's `countWhere` beside the page (`Promise.all`) only when
  `query.includeTotal`. Leave `total` off for a list too big to count on request. Cursors are signed
  with `CURSOR_KEYS` / `CURSOR_KEY_ID` and bound to the request path, the sort and the filters
  (every other parameter but `limit` and `includeTotal`); anything else is 400 `invalid_cursor`. Filters use only the
  standard's operators (`equals`, `in`, `contains`, `startsWith`, `endsWith`, `gt`, `gte`, `lt`,
  `lte`); allow on each field only the operators it needs. A filter that isn't a column of the row
  (a related row, a derived condition) gives `toWhere`, which turns the parsed condition into its
  `where` (`changedBy` on projects). A new sort field gets an index on
  (scope column, field, `id`). No offsets or page numbers.
- **Request IDs**: `utils/requestId.ts` keeps a well-formed `X-Request-Id` or makes one, returns it
  on every response, puts it on every log line and in every error body.
- **Limits**: an explicit JSON body limit on every area mount (100 KB unless a route needs more);
  413 above it, 414 for an over-long URL (`middleware/uriLength.ts`), both in the error shape.
- **Conditional requests**: a resource's `GET` and writes answer with an `ETag`
  (`utils/etag.ts`); updates take `If-Match` and answer 412 when the row changed (a service may require it: 428 when missing, said in its docs). Lock the row
  (`SELECT … FOR UPDATE`) before checking, so the check still holds when the write lands
  (`lockForWrite` in `routes/v1/projects/project/controllers.ts`).
- **Idempotency**: `POST` routes take `Idempotency-Key` (`middleware/idempotency.ts`); the key and
  response are stored with an expiry so a retry on any pod gets the same answer. Unauthenticated `POST`s
  with a one-time secret in the body (setup, password reset, email verification, shared-link unlock)
  are exempt, listed per operation in the OpenAPI and the idempotency test (5.13).
- **Rate limits** are counted in Redis (`middleware/rateLimit.ts`): one budget across pods.

<!-- project: Zeteo's API specifics. Errors: `QueryTimeoutError` is 504 `query_timeout` (a source
query past its limit), and domain classes (`SourceArchivedError` 409, `SavedQueryNotAccessibleError`,
...) extend `AppError`; nothing from a source's database reaches a caller. An ungranted or
nonexistent table, column or row is `not_found_or_not_accessible` or `not_found`, never which.
`tests/conventions/listParameters.unit.test.ts` keeps each list's OpenAPI parameters in step with
its `defineList` (`docs/lists.md`). Body limits are set per area or route (64kb to 1 MB;
`ruleJson` for a row rule). Conditional requests and idempotency are `middleware/conditional.ts`
(`withEtag`, `withEtagOf`, `ifMatch`, with a Redis lock per resource rather than `SELECT … FOR
UPDATE`), `middleware/versions.ts` (a version function for a resource whose `GET` shows fields that
change without an edit) and `middleware/idempotency.ts` (Redis, 24 h); both headers are optional
(no 428), see `docs/concurrency.md`. Rate limits: `rateLimitPreAuth` per client address before
`authenticate`, `rateLimitGeneral` per user after it (`RATE_LIMIT_PRE_AUTH_PER_SECOND`,
`RATE_LIMIT_PER_SECOND`, open when Redis is down); MCP (`mcp/redis.ts`) and the principal search
(`principals/searchRateLimit.ts`) keep their own. -->

## Authentication, Organizations and Access (5.7)

- Callers sign in through Tereo. `requireAuth` (`middleware/auth.ts`, on `@tereo-io/sdk`'s
  `auth.requireAuth`) verifies the token and sets the caller; controllers read it with
  `callerOf(req)`. It is mounted **once**: on `/v1` when there are no public routes, otherwise on
  the highest router that covers no public route (`routes` skill). Never per route.
- `requirePermission(PERMISSIONS.…)` goes on **every protected route**; a route whose access depends
  on the resource may authorize in its controller if the OpenAPI names the permission or grant in
  **Required permissions** and a convention test lists it with the reason (5.7). Levels are
  `read < write < archive < delete < admin`, each including the ones before it; a service declares
  only the levels it uses, named `zeteo.<area>.<level>`. These five are the only levels: an
  action that seems to need its own permission (export, private reads) gets the level it belongs
  to, or its own area.
- The organization comes from the **token**, never a header. Every query on organization-owned rows
  puts `organizationId` in its `where`; a row from another organization is a 404.
- Finer access rules (ownership, grants, visibility) live in one place and are called from route
  middleware or controllers, never re-implemented inline.
- Permissions, roles, event types and clients are declared in `src/definitions/` and written to
  the provisioning document (`npm run tereo:provisioning`); commit both. Nothing is created over HTTP.
- MCP tools are served through `@tereo-io/mcp`, each gated by a Tereo permission.

Zeteo's `requireAuth` is `authenticate` (`middleware/auth.ts`), mounted once on the whole `/v1`
router in `routes/v1/index.ts`; `dropCachedIntrospection` runs before it on `/v1/me`, so a UI
reloading after a permission change reads the current permissions. `callerOf(req)` gives `userId`,
`organizationId`, `permissions` and `isServiceAccount`. The permission constants are the named
exports of `definitions/tereoDeclaration.ts` (`SOURCES_WRITE`, `GRANTS_READ`, ...), every guard is
built with `asGuard` (`middleware/guards.ts`), and `allowOwnerOr(PERM, locate)`
(`middleware/uploadOwner.ts`) lets an upload source's owner through. Finer access rules live in
`grants/access.ts` and `grants/visibleCatalog.ts` (grants and row rules), `uploads/ownership.ts`,
`saved-queries/access.ts`, `dashboards/decide.ts` and `measures/access.ts`.

<!-- project: Zeteo is not organization-scoped: no permission is organization-assignable and its rows
carry no `organizationId`, so the organization rules above do not apply. What a caller may read is
decided by grants, upload-source ownership and sharing. MCP tools (`src/mcp/`) are each gated on
`zeteo.mcp.read` and require `zeteo.data.read`. -->

## Database Layer (5.4)

- Prisma calls live in `utils/db/<table>.ts`, one file per table (or per closely related table family), gathered into one default export
  by `utils/db/index.ts`: `db.projects.findInOrganization(id, orgId)`. Code outside `utils/db/`
  never calls Prisma.
- Every write function takes an optional `tx?: Prisma.TransactionClient` (`tx ?? prisma`).
- **Transactions open in controllers**, through `withTransaction(async (tx) => …)` from
  `utils/transaction.ts`; nothing outside `utils/` calls `$transaction`. Audit and events go on
  that `tx` (`outbox` skill).
- **No network call inside a transaction** (Tereo, an HTTP API, a Redis publish): the round trip
  holds row locks and a connection. `utils/tereo.ts` refuses Tereo calls made inside one.
- **Raw SQL** names the schema on every table: `"<area>"."projects"`, `"core"."core_outbox"`.
- **Statement timeout**: every connection gets `statement_timeout` (30 s default,
  `DB_STATEMENT_TIMEOUT_MS`, in `utils/db/prisma.ts`). Known-long work raises it for its own
  transaction with `withStatementTimeout` (`SET LOCAL`); nothing turns it off.

<!-- project: In Zeteo, transactions open in controllers, MCP tools and jobs, and services take `tx`
and never open one; the documented exceptions are `catalog/refresh.ts`, `uploads/loading.ts` (swap,
Sheets sync) and `engine/record.ts`. A transaction's statement timeout is `withTransaction`'s
`timeoutMs` option (there is no `withStatementTimeout`). `utils/db/` also holds every raw SQL
statement, and `tests/conventions/dbBoundary.unit.test.ts` holds the boundary with no allowlist.
Reading from a user's source (`sources/pools.ts`, `adapters/`) happens outside any transaction; a
user query on Postgres runs in `BEGIN TRANSACTION READ ONLY`; identifiers in SQL sent to a source
come only from catalogue rows and values are bound parameters. -->

## Prisma Conventions and Migrations (5.5, 5.6)

- One `prisma/schema.prisma`; every model and enum carries `@@schema("<area>")`.
- `id String @id @default(uuid(7)) @db.Uuid`; camelCase fields with `@map("snake_case")`,
  `@@map("table_name")`; `createdAt @default(now())`, `updatedAt @updatedAt`, both mapped.
- **Actors**: every mutation records who made it (`createdBy`, `updatedBy`, `userId`, …), a Tereo
  user id: a person, a client's service account, or the service's system user for background work.
  In an app service it is a `@db.Uuid` without a foreign key (users live in Tereo).
- **Archive, don't delete**: `archivedAt DateTime? @map("archived_at")` + `@@index([archivedAt])`;
  changes to archived rows are refused (409 `resource_archived`). Users and organizations are
  deactivated or archived, never deleted.
- Migrations: `npm run db:migrate -- --name <name>` (`prisma migrate dev --create-only`), review
  the SQL, then `npm run db:migrate:deploy`. Append raw SQL only for range partitioning,
  partial/opclass/GIN indexes and CHECK constraints, or an idempotent hand-written data migration
  (backfill, rename of stored values) with a comment saying what it does. On a partitioned table delete only the
  PK-reset statement Prisma emits (`prisma/migrations/*_init/migration.sql` partitions
  `project_activity`).

<!-- project: Zeteo's `<area>` is the schema of the area that owns the table (`"core"` for the
outbox); a move between schemas is a hand-written `ALTER TABLE ... SET SCHEMA` migration, never
Prisma's drop and create. Catalogue ids are stable: grants reference table, column and relation
ids, so a refresh marks `missingSince` and never deletes or renumbers (`docs/catalog.md`). Sources
are archived, except upload sources, which have an explicit delete. The actor is recorded in each
mutation's audit entry (`SYSTEM_USER_ID` in `definitions/systemUser.ts` for background work)
and in `created_by`/`updated_by` columns (`archived_by` on sources). `runs.query_runs` is
range-partitioned by month on `created_at` (raw SQL in its migration; the primary key is `(id,
created_at)`); `jobs/runsHousekeeping.ts` creates the coming months' partitions and drops those
older than `QUERY_RUNS_RETENTION_DAYS`. -->

## Outbound HTTP (5.9, 5.16)

- Every call to a third-party API goes through `@dianemo/core` (rate limits, retries). Integrations
  with a specific vendor belong in dianemo-plugins, one package per vendor, never in the service.
  Protocol clients (OIDC, SMTP) and webhook delivery don't use it, but still go through the SSRF
  guard.
- A request to a **URL a user supplied** goes through the SSRF guard (`utils/ssrfGuard.ts`): it
  refuses private, loopback, link-local and metadata addresses after DNS and on every redirect,
  and connects only to the address it checked.

<!-- project: Zeteo's one outbound integration is Google Sheets, through `@dianemo/core` and
`@dianemo/plugin-google` (`src/google/handler.ts`). Its SSRF guard is `sources/network.ts`
(`SOURCE_ALLOWED_HOSTS`, `resolveAllowed`): the one decision whether Zeteo may connect to a source's
host. -->

## Runtime (5.16) and High Availability (5.13)

- **HTTP server**: `utils/httpServer.ts` sets `keepAliveTimeout` above the load balancer's idle
  timeout, `headersTimeout` above that, and `requestTimeout`.
- **Redis**: one module, `utils/redis.ts`: reconnect with backoff (`redisRetry.ts`), retry only
  commands that are safe to retry (one queued while disconnected waits out a few reconnects; one in
  flight when the connection drops fails rather than being resent), and time every command out
  (`commandTimeout`), so a stalled Redis can't hang a request.
- **Secrets in the database** are sealed with AES-256-GCM under `ENCRYPTION_KEYS` /
  `ENCRYPTION_KEY_ID`, tagged with the key id (`utils/encryption.ts`), write-only through the API,
  never logged.
- **Caches** are bounded (size and expiry, `utils/boundedCache.ts`). When a stale value would be
  wrong (permissions, keys, access settings), the change is broadcast on Redis pub/sub and every
  pod drops its copy (`utils/cacheBroadcast.ts`, `utils/projectCache.ts`), after commit.
- **Retention**: every table that grows without bound has a retention job with its period in
  configuration; high-volume tables are range-partitioned by month (by day when a month is too
  large to drop at once), and a job creates future
  partitions and drops expired ones (`utils/partitions.ts`, `jobs/projectActivityPartitions.ts`).
- **Many pods**: jobs claim rows with `FOR UPDATE SKIP LOCKED`; work only one pod may do takes a
  lock: a Postgres advisory lock (`pg_try_advisory_xact_lock`) or a Redis lock with an expiry.
  Nothing another pod needs lives in memory or on local disk: files go to object storage or a
  `ReadWriteMany` volume.
- **Shutdown**: on `SIGTERM`, fail readiness (`utils/lifecycle.ts`), drain sockets and HTTP, let
  jobs finish, close Redis and Postgres, exit within `SHUTDOWN_TIMEOUT_SECONDS` (`index.ts`'s `stop`).
- **Health**: `/health/live` checks only the process. `/health/ready` fails while the pod is still
  starting or draining, and checks only what the pod can't serve without (`utils/health.ts`). It
  doesn't check Postgres or Redis: an outage would take every pod out at once, so requests answer
  503 instead.

<!-- project: Zeteo's runtime specifics. Secrets in the database (source settings, the Google key)
are sealed by `utils/crypto/envelope.ts` under `ZETEO_MASTER_KEY`. Results are cached only in
Redis (`engine/resultCache.ts`); in-process caches are short-lived `utils/boundedCache.ts` ones, and
the calendar's is dropped on every pod through `utils/invalidation.ts` (`announce`/`onInvalidate`
on one Redis channel) after a change commits. Every Redis command is bounded by
`REDIS_COMMAND_TIMEOUT_MS`. Jobs take a Redis lock per source; schema-affecting work takes a
Postgres advisory lock (`catalog/lock.ts`, `measures/lock.ts`, `uploads/`); per-user query
concurrency is Redis leases (`engine/limits.ts`). Retention is `jobs/runsHousekeeping.ts` (runs past
`QUERY_RUNS_RETENTION_DAYS`: monthly `query_runs` partitions created ahead and dropped once
expired; stale exports closed). Readiness answers 503
while `drainRequests` runs (`utils/health.ts`); there is no `GET /health`, and a new public path
stays clear of the UI's reserved paths (`ui/reserved.ts`). -->

## Websockets (5.14)

For services that push live updates (`templates/service/packages/exampleo/src/websocket/`):

<!-- project: Zeteo pushes no live updates and has no websockets; this section does not apply. -->

- socket.io on `/ws` with the Redis adapter; `transports: ["websocket"]` only, so no sticky
  sessions. The Tereo token comes in the handshake's `auth`; no cookies, no credentialed CORS.
- **Messages come from the outbox**: the change writes a realtime row in its transaction
  (`utils/realtime.ts`); the worker's relay job publishes it through the Redis emitter after commit
  (`jobs/realtimeRelay.ts`). API pods never emit directly.
- **Hints, not data**: `{ type: "project.changed", id }`. Clients refetch; there is no replay. The
  exception is a stream whose clients can't refetch everything they show (chat): its messages may
  carry data when each has a cursor the client resyncs from on reconnect, and the service's docs
  say which messages do.
- **Rooms** are `<kind>:<id>`: each socket joins `user:<id>` and `org:<id>` (the organization the
  token is scoped to, when principals are per organization); `subscribe` to a resource room
  (`project:<id>`) is checked against the caller's permissions.
- **Re-checks**: a socket closes when its token expires and leaves rooms (or disconnects) when
  access is lost. Per-user and per-pod caps are enforced at handshake (`websocket/limits.ts`).
- The `-sdk` package exports the message names, payload types and room-name helpers, nothing else
  for sockets (`templates/service/packages/exampleo-sdk/src/realtime.ts`).

## Environment, Logging, Telemetry

- One schema, `src/env.ts`, default export `env`. Add a variable with a Zod type and a default;
  empty values count as unset. Never read `process.env` elsewhere. Document it in
  `docs/configuration.md` and `.env.example`.
- Pino, object first: `logger.info({ projectId }, "msg")`; errors under `err`
  (`logger.error({ err }, "msg")`). `request_id` is added during a request, `trace_id` and
  `span_id` when traced (`src/telemetry/`, loaded with `node --import`).

## Deployment (5.12)

- `docker/Dockerfile` builds two images: `runtime` (the app, non-root `nodejs`, `HEALTHCHECK` on
  `/health/ready`, no Prisma CLI) and `migrate` (the Prisma CLI and migrations, published as
  `ghcr.io/vivo-us/zeteo-migrate`). The Helm chart's migration hook and `docker-compose.yml`
  run the `migrate` image.
- `charts/zeteo`: separate `api` and `worker` Deployments, PDBs, probes, and
  `terminationGracePeriodSeconds` longer than `SHUTDOWN_TIMEOUT_SECONDS`.

<!-- project: Zeteo's `docker/Dockerfile` has `build`, `ui`, `migrate` and `runtime` stages; the
runtime image (`ghcr.io/vivo-us/zeteo`) also ships the UI's build and the MCP card, and its
`HEALTHCHECK` is role-aware. `charts/zeteo` adds a migration hook Job; CI runs `helm lint --strict`
and renders each `charts/zeteo/ci/*-values.yaml`. Change the chart with any change to roles,
probes, environment variables or images (`docs/deployment.md`). -->

## Adding a Resource

Follow the `new-feature` skill: declaration → model and migration → `utils/db/<table>.ts` → routes
(`routes` skill) → transaction with audit, event and realtime hint (`outbox` skill) → OpenAPI
(`openapi` skill) → tests (`test` skill) → docs (`docs` skill).

## DO

- Validate every input with `validateBody/Params/Query`; throw error classes for every failure
- Keep Prisma in `utils/db/`; open transactions in controllers with `withTransaction`
- Record audit, events and realtime hints on the transaction's `tx`
- `requirePermission()` on every protected route; scope every query by the caller's organization
- Archive instead of deleting; record the actor on every mutation
- `.js` on every relative import, directory imports included (`./projects/index.js`)
- Sort imports with `npm run sort-imports`

## DON'T

- Never `res.status(400).json(...)`; throw
- Never call Tereo or any HTTP API inside a transaction, or send audit/events after commit by HTTP
- Never put `requireAuth` on individual routes, or a public route outside `/v1`
- Never read `process.env` outside `env.ts`; never write raw SQL without the schema prefix
- Never use `any`: `unknown` and narrow
- Never fetch a user-supplied URL except through the SSRF guard; never return or log a secret
- Never keep state another pod needs in memory; never leave a cache unbounded

Related skills: `routes`, `outbox`, `openapi`, `test`, `docs`, `new-feature`.

Per-area notes: `packages/zeteo/docs/` (`sources.md`, `catalog.md`, `grants.md`, `row-rules.md`,
`querying.md`, `export.md`, `saved-queries.md`, `dashboards.md`, `measures.md`, `calendar.md`,
`uploads.md`, `mcp.md`, `azure-sql.md`, `admin-ui.md`, `lists.md`, `concurrency.md`,
`deployment.md`, `configuration.md`, `errors.md`); and the repo's `CLAUDE.md`.

<!-- project: Never use `git stash` in this repository: its refs are shared across worktrees. -->
