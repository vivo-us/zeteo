---
name: new-feature
description: End-to-end checklist for adding a feature to Zeteo — declaration, schema, routes, transaction with audit, OpenAPI, MCP tools, tests, SDK, UI, docs and version plan
disable-model-invocation: true
argument-hint: "<feature-name> [area]"
---

# New Feature Checklist

End-to-end guide for adding **$ARGUMENTS** to Zeteo.

The service is one package, `packages/zeteo`, with one Postgres database (one schema per data area, and
`core`) and Redis. Paths below are relative to `packages/zeteo` unless they start with `packages/`.
There is no webhook or realtime layer here: background work is the two timers in
`src/jobs/`, started by `index.ts`. Read `CLAUDE.md` (the layout table and key conventions) and the
area's page in `docs/` first; the design spec is `docs/superpowers/specs/2026-11-12-zeteo-design.md`
(kept out of version control).

Before you start: Zeteo stays generic. An external API integration belongs in
[dianemo-plugins](https://github.com/dianemo/dianemo-plugins), not here.

## Step 1: Declaration (`src/definitions/tereoDeclaration.ts`)

- [ ] Permissions `zeteo.<area>.<level>` as constants next to the others (`SOURCES_READ`,
      `DATA_EXPORT`, …), each with its description; `read < write` is hierarchical
      (`utils/permissions.ts`). None are organization-assignable
- [ ] Roles (`zeteo_admin`, `zeteo_user`, `zeteo_mcp_user`), only if an existing role should not
      simply cover the new permission
- [ ] Audit events: a name in `AUDIT_EVENTS` with its description, and its verb in
      `utils/transaction.ts`'s `VERB` map
- [ ] `npm run tereo:provisioning` (in `packages/zeteo`), and commit `tereo-provisioning.json`
      with the source
- [ ] Never declare under another service's namespace

## Step 2: Database (`prisma/schema.prisma`, `src/utils/db/`)

- [ ] The model with `@@schema("<area>")` (the Postgres schema of the `routes/v1/` area that owns it, `sources`, `grants`, ...; a new area adds one to the datasource's `schemas`), snake_case `@@map` and `@map`; ids and actor columns as
      the neighbouring models have them; `@@index` the columns lists filter on
- [ ] `npx prisma migrate dev --create-only --name <name>`; append raw SQL only for what Prisma
      cannot express (partial indexes, CHECK constraints); then `npx prisma generate`
- [ ] Raw SQL names the schema (`"sources"."source_tables"`); there is no `public` schema
- [ ] `src/utils/db/<table>.ts`, added to `src/utils/db/index.ts` (`db.sources.…`)
- [ ] Catalogue rows are never deleted or re-ided (`missingSince`); grants point at their ids

## Step 3: Access

- [ ] Add the access rule where the service decides it (`src/grants/`, `src/saved-queries/access.ts`,
      `src/measures/access.ts`), never inline in a controller
- [ ] A table, column or resource the caller may not see answers as a missing one
      (`not_found_or_not_accessible`, `saved_query_not_accessible`), with no cause told apart

## Step 4: Routes (`src/routes/v1/`)

Folders mirror the URL; each `index.ts` only wires routes; `controllers.ts`, `schemas.ts` and
`middleware.ts` beside it; every `:param` mounts from its own singular folder
(`tests/conventions/routeLayout.unit.test.ts`).

- [ ] `schemas.ts`: Zod, `validateBody/Params/Query` from `utils/validateReq.ts`; strings through
      `noNul` (`utils/text.ts`); lists through `defineList` (`utils/cursor.ts`, `docs/lists.md`), every API field camelCase
- [ ] `controllers.ts`: `callerOf(req)`; `db.*` and the area's `service.ts`; `AppError` subclasses,
      never `res.status(…).json(…)`
- [ ] `index.ts`: `authenticate`, then `requirePermission(…)` on every route; static paths, then
      `:param` mounts, then `/`
- [ ] A host the user supplies is connected to only through `sources/network.ts`'s
      `resolveAllowed`; a secret the feature stores is sealed (`utils/crypto/envelope.ts`),
      write-only and never logged
- [ ] A new error code goes in `docs/errors.md`
- [ ] ESM `.js` on every relative import; `npm run sort-imports`

## Step 5: Transaction and Audit

- [ ] The controller (or MCP tool) opens `withTransaction(async (tx) => …)` (`utils/transaction.ts`),
      which writes its audit entries to `core.outbox`; the service's write takes `tx` and calls
      `audit(tx, { … })`
- [ ] No network call (Tereo lookups, source reads) inside the transaction; read from a source
      outside any transaction
- [ ] A new periodic job lives in `src/jobs/`, is safe on many processes (a Redis lock per unit
      of work) and is started by `index.ts`

## Step 6: OpenAPI (`openapi/`)

Follow the `openapi` skill.

- [ ] Path file `openapi/paths/<area>/<resource>.yaml`, keyed by the full path (`/v1/…`), a
      **Required permissions** block with matching `security` scopes, and a root `paths:` entry; a tag in an `x-tagGroups` entry
- [ ] Schemas in `openapi/components/<area>/schemas.yaml`
- [ ] `npm run openapi:build` and commit `openapi/bundled-openapi.yaml`

## Step 7: MCP, if an AI should reach it (`src/mcp/`)

- [ ] A tool in the area's tools file (`savedQueryTools.ts`, `measureTools.ts`, …), gated on
      `zeteo.mcp.read` and `zeteo.data.read`, built from the caller's visible catalogue only, under
      the API's rules; keep descriptions under 1,500 characters
- [ ] The worked examples and rules in `reference.ts`; then `npm run plugin:reference` and commit
      the plugin's `reference.md` files with it. Update `docs/mcp.md`

## Step 8: Tests (`src/tests/`)

Rules: `src/tests/README.md`. Two projects, `unit` (no server) and `int` (one real server).

- [ ] `tests/routes/v1/<URL path>/<folder>.test.ts`, with `.validation.unit`, `.permissions` and
      `.audit` files beside it as in `tests/routes/v1/sources/`; `// @module-tag` lines first
- [ ] Callers from `tests/support/callers.ts` (a real Tereo's tokens): `serviceCaller(permissions)` per permission level
- [ ] Cover: create, read, update, remove, list with paging, sort and filters (`invalid_cursor` on a foreign cursor); 403 without the
      permission, 400 on bad input, 404 on unknown or unseen ids
- [ ] The audit outbox row for each mutation, and none after a rollback
- [ ] A query-language change: tests on both engines (`(postgres)` and `(azure-sql)`)
- [ ] Run focused tests while working; the full suite runs in CI (`npm run test:unit` is quick)

## Step 9: SDK (`packages/zeteo-sdk/`), if apps should call it

- [ ] A call in `src/calls/<area>.ts`, registered in `src/operations.ts`, with types in `src/types/`
- [ ] `src/tests/operations.drift.test.ts` checks the SDK against the bundled spec; add the call's
      test beside the others in `src/tests/calls/`
- [ ] README example for the new call. Nothing is in production yet, so change names and shapes
      freely, with no shims

## Step 10: UI (`packages/zeteo-ui/`), if people use it

- [ ] A feature folder in `src/features/<feature>/`, its page under `src/app/`; built from
      `@kosmeo-ui/react`; gated on the permission the API requires, with the API's 403 still handled
- [ ] `npm run check` there also runs `scripts/check-routes.mjs`, which keeps routes clear of
      zeteo's reserved paths
- [ ] A Playwright test in `packages/zeteo-e2e/browser/` for the main flow (`npm run test:e2e -- --browser`)

## Step 11: Documentation

Follow the `docs` skill.

- [ ] `docs/<area>.md`, `docs/configuration.md` and `.env.example` for each new env variable
      (`src/env.ts`), `docs/errors.md` for each new code
- [ ] Root `README.md` _Documentation_ and _Current state_, and `CLAUDE.md` if the layout or
      conventions changed

## Step 12: Finalize

- [ ] `npm run format && npm run sort-imports && npm run lint && npm run check` from the root
- [ ] `npm run version-plan` from the root for each release group the change touches: `core`
      (zeteo and zeteo-ui, tagging the image) and `sdk` (`@zeteo-io/sdk`)
- [ ] Open the PR with the `pr-description` skill; never merge without Aaron's say-so
