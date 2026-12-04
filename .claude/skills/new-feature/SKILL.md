---
name: new-feature
description: End-to-end checklist for adding a feature to this service — declaration, schema, routes, transaction with audit, events and realtime hints, OpenAPI, tests, SDK, UI, docs and version plan
disable-model-invocation: true
argument-hint: "<feature-name> [area]"
---

# New Feature Checklist

End-to-end guide for adding **$ARGUMENTS** to the service.

The service is one package, `packages/zeteo`, with one Postgres database and a schema per area.
Paths below are relative to `packages/zeteo` unless they start with `packages/`. Commands are in
the `dev` skill; patterns in `backend`, `routes`, `outbox`, `openapi`, `test`, `docs` and `ui`.

Worked example: the projects area of the service template in the
[VIVO coding standards](https://github.com/vivo-us/vivo-coding-standards) repository
(`templates/service/packages/exampleo/`, documented in its `docs/projects.md`). Each step names the
template file to follow.

Zeteo's areas are the folders under `src/routes/v1/` (sources, grants, identity keys, principal
limits, catalog, query, export, runs, saved queries, dashboards, saved panels, uploads,
connections, calendar, principals, me), each with its domain module in `src/<area>/`, plus the MCP
server in `src/mcp/`. Read `CLAUDE.md` (the layout table and key conventions) and the area's page in
`docs/` first; the design spec is `docs/superpowers/specs/2026-11-12-zeteo-design.md` (kept out of
version control).

<!-- project: Zeteo differs from the template in ways that change several steps below. It has no
webhooks and no realtime: skip the event types, `emit`, realtime hints, socket messages and webhook
definitions; a mutation writes audit events only (`AUDIT_EVENTS` with its description and its verb in
`utils/transaction.ts`'s `VERB` map; `outbox` skill). It is not organization-scoped: no
`organizationId`, and access is grants, ownership and sharing (`src/grants/`,
`src/saved-queries/access.ts`, `src/measures/access.ts`); what a caller may not see answers as a
missing one (`not_found_or_not_accessible`, `saved_query_not_accessible`). Permission constants are
named exports (`SOURCES_READ`, ...), not `PERMISSIONS`. `requireAuth` is `authenticate`. No
partitioning; catalogue rows are never deleted or re-ided (`missingSince`). The SSRF guard is
`sources/network.ts`'s `resolveAllowed` and secrets are sealed by `utils/crypto/envelope.ts`.
`If-Match` is `ifMatch` with a Redis lock per resource (`middleware/conditional.ts`), not a row lock.
Services take `tx`; the controller, MCP tool or job opens the transaction. Tests use
`serviceCaller(permissions)` and `humanCaller` from `tests/support/callers.ts` (a real Tereo's
tokens), with `.validation.unit` and `.audit` files as in `tests/routes/v1/sources/` (and
`.permissions` as in `tests/routes/v1/calendar/`);
a query-language change is tested on both engines (`(postgres)` and `(azure-sql)`). An SDK call goes
in `packages/zeteo-sdk/src/calls/<area>.ts`, registered in `src/operations.ts`, with types in
`src/types/`; `src/tests/operations.drift.test.ts` checks it against the bundled spec. The UI's
Playwright tests are in `packages/zeteo-e2e/browser/` (`npm run test:e2e -- --browser`). There is no
`openapi:check`: run `npm run openapi:build` in `packages/zeteo` and commit
`openapi/bundled-openapi.yaml`. Version plans: `core` (zeteo and zeteo-ui, tagging the image) and
`sdk` (`@zeteo-io/sdk`). Never merge a PR without Aaron's say-so. -->

<!-- project: An external API integration belongs in
[dianemo-plugins](https://github.com/vivo-us/dianemo-plugins), not in Zeteo. -->

<!-- project: Zeteo's extra step, MCP, if an AI should reach the feature (`src/mcp/`): a tool in the
area's tools file (`savedQueryTools.ts`, `measureTools.ts`, ...), gated on `zeteo.mcp.read` and
`zeteo.data.read`, built from the caller's visible catalogue only, under the API's rules, its
description under 1,500 characters; the worked examples and rules in `reference.ts`, then
`npm run plugin:reference` and commit the plugin's `reference.md` files with it; update
`docs/mcp.md`. -->

Before you start: the service stays generic. A need specific to one consuming app belongs in that
app, through the service's public API and provisioning documents.

## Step 1: Declaration (`src/definitions/`)

- [ ] Permissions `zeteo.<area>.<level>`, declaring only the levels the feature uses:
      `read < write < archive < delete < admin`, each including the ones before it. These five are
      the only levels: an action that seems to need its own (export, private reads) gets the level
      it belongs to, or its own area. Add each to the `PERMISSIONS` constant
      (`definitions/tereoDeclaration.ts`)
- [ ] Roles, only if an existing role shouldn't simply cover the new permissions
- [ ] Webhook event types `zeteo.<resource>.<verb>`: in the `-sdk` package's event list and
      with a description in the declaration
- [ ] `npm run tereo:provisioning`, and commit the regenerated document with the source
- [ ] Never declare under another service's namespace

## Step 2: Database (`prisma/schema.prisma`, `src/utils/db/`)

- [ ] The model with `@@schema("<area>")`, `@@map("snake_case_table")`, `@map("snake_case")`
      columns; `id String @id @default(uuid(7)) @db.Uuid`; `organizationId` when
      organization-owned; actor columns (`createdBy`, `updatedBy`) holding Tereo user ids;
      `createdAt`, `updatedAt`; `archivedAt` for anything retired, never deleted; `@@index` the
      columns lists filter on
- [ ] `npm run db:migrate -- --name <name>`; append raw SQL only for partitioning, partial/opclass
      indexes and CHECK constraints; on a partitioned table delete only the PK-reset statement
- [ ] A table that grows without bound gets a retention job, its period in configuration; a
      high-volume one is range-partitioned by month, or by day when a month is too large to drop at
      once (`utils/partitions.ts`)
- [ ] Raw SQL names the schema (`"<area>"."projects"`)
- [ ] `src/utils/db/<table>.ts` (find, list, create, update, archive, …), each write taking an
      optional `tx`; add it to `src/utils/db/index.ts` (`utils/db/projects.ts`)

## Step 3: Access

- [ ] Add or extend the access rule where the service decides access, never inline in a controller
- [ ] Rows from another organization, or rows the caller may not read, are 404s

## Step 4: Routes (`src/routes/v1/`)

Follow the `routes` skill (`routes/v1/projects/`).

- [ ] `schemas.ts`: `z.strictObject` bodies, `z.guid()` params, the list's `defineList` and its
      query schema with its filters (`utils/cursor.ts`), with an index for each sort field
- [ ] `controllers.ts`: `validateBody/Params/Query`; `callerOf(req)`; `db.*`, never Prisma;
      error classes, never `res.status(…).json(…)`; lists answer the list's `page(…)`, `{ data, hasMore, limit, nextCursor, prevCursor }`;
      decide whether the list offers `includeTotal`
- [ ] `ETag` on the resource's `GET` and writes; `If-Match` → 412 on updates, checked under a row
      lock (`project/controllers.ts`'s `lockForWrite`)
- [ ] `index.ts`: `requirePermission(PERMISSIONS.…)` on every route; `idempotent` on `POST`s;
      item routes in a singular `:param` folder (`Router({ mergeParams: true })`)
- [ ] `requireAuth` is already mounted above (once, on the highest router covering no public
      route); a public route is mounted before it, under `/v1`
- [ ] A user-supplied URL is fetched only through `utils/ssrfGuard.ts`; a third-party API only
      through `@dianemo/core`
- [ ] A secret the feature stores is sealed (`utils/encryption.ts`), write-only, never logged
- [ ] A new error code goes in `docs/errors.md`
- [ ] ESM `.js` on every relative import; `npm run sort-imports`

## Step 5: Transaction, Audit, Events, Realtime

Follow the `outbox` skill (`routes/v1/projects/controllers.ts`'s `createProject`).

- [ ] Each mutation runs in `withTransaction(async (tx) => …)`, opened in the controller
- [ ] `audit(tx, { userId, organizationId, action, entityType, entityId, … })`, with
      `computeChanges(old, new)` for updates
- [ ] `emit(tx, { organizationId, eventType, entityType, entityId, data })`
- [ ] A realtime hint (`publish(tx, rooms, message)`) if a UI shows the resource; its message type
      and room helper in the `-sdk` package
- [ ] No network call inside the transaction; cache invalidation after commit
- [ ] A new background job is safe on many workers (`FOR UPDATE SKIP LOCKED`, an advisory lock or a
      Redis lock with an expiry)
      and scheduled in `worker.ts`

## Step 6: OpenAPI (`openapi/`)

- [ ] Path file `openapi/paths/<area>/<resource>.yaml`, keyed by the full path (`/v1/…`)
- [ ] Each operation's permission as its security scope (`BearerAuth: [<permission>]`) **and** in
      a **Required permissions** block; public operations `security: []`
- [ ] Schemas in `openapi/components/<area>/schemas.yaml`; a tag in that area's `x-tagGroups`
- [ ] Webhook definitions for new event types
- [ ] `npm run openapi:build` and commit the bundle

## Step 7: Tests (`src/tests/`)

Follow the `test` skill (`tests/routes/v1/projects/`).

- [ ] `tests/routes/<URL path>/<folder>.test.ts`, plus `.validation.unit` and `.permissions` files;
      `// @module-tag` lines first; 800 lines at most per file
- [ ] Real Tereo tokens of the test clients; a client per access level the feature adds, declared in
      the test provisioning document. No test-mode auth
- [ ] Cover: create, read, update, archive/restore, list with cursor pagination (each sort and
      filter, a refused filter, paging back with `prevCursor`, the total or its refusal, and a
      cursor read with another sort or filters is 400 `invalid_cursor`), 412 on a stale `If-Match`
- [ ] Cover: 403 without the permission, 400 on bad input, 404 on unknown or unreadable ids
- [ ] The audit and webhook outbox rows for each mutation, written in its transaction; none after
      a rollback; a socket message after a change, if the feature sends one
- [ ] A job's test calls its exported function directly

## Step 8: SDK (`packages/zeteo-sdk/`), if consumers need it

- [ ] Types and a client method; event types; message types and room helpers for sockets
- [ ] Unit tests, and type tests (`*.test-d.ts`) pinning the new public types
- [ ] README examples for the new method (`npm run readme:check` type-checks and runs them)
- [ ] `npm run pack:check`: exports and declared dependencies still match the build
- [ ] Breaking change → `major` version plan

## Step 9: UI (`packages/zeteo-ui/`), if the repo has one

Follow the `ui` skill.

- [ ] A feature folder (`src/features/<feature>/`) with its `api/`, `components/`, `hooks/` and
      `index.ts`; its page in `src/app/routes/`. No import from another feature
- [ ] Built from `@kosmeo-ui/react`; a missing primitive goes upstream, not a one-off here
- [ ] Gated on the permission the API requires; the API's 403 still handled
- [ ] Live updates through the one socket hook in `lib/realtime.ts`, invalidating the feature's
      queries
- [ ] A Playwright test in `packages/zeteo-e2e` for the feature's main flow

## Step 10: Documentation

Follow the `docs` skill.

- [ ] `docs/<area>.md`: what the feature does, its rules, routes and permissions, side effects,
      jobs
- [ ] `docs/configuration.md` and `.env.example` for every new env variable; the chart's
      `values.yaml` if a deploy must set it
- [ ] `docs/errors.md` for every new error code
- [ ] Root `README.md` _Current state_ and `CLAUDE.md` if layout or conventions changed

## Step 11: Finalize

- [ ] `npm run format`, `npm run sort-imports`, `npm run lint`, `npm run check`
- [ ] `npm run test:unit` plus the feature's own `int` files (the full suite runs in CI)
- [ ] `npm run openapi:check` if the spec changed
- [ ] `npm run version-plan` for every released package the feature changed; breaking = `major`
- [ ] Open the PR and fill it with the `pr-description` skill
