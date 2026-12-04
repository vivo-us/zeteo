---
name: routes
description: Route layout standards for zeteo's Express routers (packages/zeteo/src/routes). Use when adding, moving, renaming or reviewing a route, router, controller, route schema or route-local middleware; when deciding where a new endpoint's files go, where authenticate is mounted or what order to register routes in; or when routeLayout.unit.test.ts fails.
paths:
  - packages/zeteo/src/routes/**
  - packages/zeteo/src/middleware/**
  - packages/zeteo/src/tests/conventions/routeLayout.unit.test.ts
---

# Route Layout

The folder tree under `packages/zeteo/src/routes` mirrors the URL, one folder per segment, and every
folder has the same files. `src/tests/conventions/routeLayout.unit.test.ts` enforces the mechanical
rules; registration order and where `authenticate` goes are checked in review.

## The Tree

`routes/index.ts` is the root: it mounts `/health` (`routes/health/`, two public routes, `GET /live` and `GET /ready`;
neither probes Postgres or Redis, and readiness answers 503 while the process drains) and the API under `/v1` (`routes/v1/`). **A new
API route goes under `routes/v1/`.**

`routes/v1/index.ts` runs `rateLimitPreAuth`, mounts the public routes (`ui-config`, the admin UI's
settings), runs `dropCachedIntrospection` on `/me`, then mounts `authenticate` once on the
whole `/v1` router, then one router per area: `calendar`, `catalog`, `connections`, `dashboards`,
`export`, `grants`, `identity-keys`, `me`, `principal-limits`, `principals`, `query`, `runs`,
`saved-panels`, `saved-queries`, `sources`, `uploads`. A new public route goes before `authenticate`, says `security: []` in
the OpenAPI and is listed in `PUBLIC` in `tests/conventions/routeGuards.unit.test.ts`.

Outside `routes/`, `app.ts` mounts the MCP router (`/mcp`, when on), `ui/` (`uiRouter()` after `routes`, so it owns every path the API doesn't) and the catch-all
`NotFoundError`. JSON bodies are parsed **per area or route**, not globally: `express.json({ limit })`
or `ruleJson("64kb")` (`middleware/ruleJson.ts`) sits in the area's `index.ts` (for example 1 MB on
`POST /v1/sources`).

## Authentication and Permissions

- **`authenticate`** (`middleware/auth.ts`; tereo verifies the bearer token, 401 `unauthorized`,
  and `req.caller` is set) is mounted **once**, on `/v1` in `routes/v1/index.ts`. Never per route.
  A public route would be mounted before that line and marked public in the OpenAPI spec.
- **`requirePermission(PERM)`** (hierarchical `read < write < archive < delete < admin`,
  `utils/permissions.ts`) goes on **every protected route**, in its `index.ts`. Use the constants
  from `definitions/tereoDeclaration.ts` (`SOURCES_WRITE`, `GRANTS_READ`, `DATA_EXPORT`, ...), not
  string literals. `requireAnyPermission([...])` takes several.
- Routes whose access depends on the resource use `allowOwnerOr(PERM, locate)`
  (`middleware/uploadOwner.ts`): the permission, or the owner of the upload source `locate` finds.
  Route-local lookups (`sourceOfGrant`) live in the folder's `middleware.ts`.
- Controllers read the caller with `callerOf(req)`.

## Files in a Folder

| File             | Holds                                                           | Never holds                                       |
| ---------------- | --------------------------------------------------------------- | ------------------------------------------------- |
| `index.ts`       | Exactly one `Router()` and its `router.<verb>/use(...)` calls   | Function definitions (no `=>`, no `function`)     |
| `controllers.ts` | Handlers: functions that answer the request                     | Routers, route registration                       |
| `schemas.ts`     | Zod schemas and their `z.infer` types (the only file with `z.`) | Anything else                                     |
| `middleware.ts`  | Middleware used only by this folder's routes                    | Middleware several areas share: `src/middleware/` |

A schema shared with a nested route stays in the parent's file and is imported from `../schemas.js`.
Handlers call the domain modules (`src/<area>/service.ts`) and hold little logic themselves.

## `:param` Folders

Every `:param` is its own folder, named for the **singular** of what it addresses, mounted one
segment at a time:

| URL                                  | Folders                        |
| ------------------------------------ | ------------------------------ |
| `/grants/:grantId`                   | `grants/grant/`                |
| `/sources/:sourceId`                 | `sources/source/`              |
| `/sources/:sourceId/tables/:tableId` | `sources/source/tables/table/` |

- Parent: `grantsRouter.use("/:grantId", grantRouter)`, a single-segment path, always `use`.
- Item: `Router({ mergeParams: true })`, its own routes at `"/"`.
- Never a `:param` in a verb route or inside a longer path (the test fails on both).
- Folder names match the URL segment, kebab-case (`identity-keys/`, `saved-queries/`).

## Registration Order

Within an `index.ts`, most specific first: path-less middleware; static paths (sub-routers and
actions such as `/effective`, `/archive`); `:param` mounts; then the generic `/` routes.
`routes/v1/grants/index.ts` is the model: `/effective`, then `/:grantId`, then `GET /` and `POST /`.
HEAD before GET on the same path.

## Common Mistakes

| Mistake                                 | Symptom                                           | Fix                                                        |
| --------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------- |
| Item router without `mergeParams`       | `req.params.<id>` is `undefined`; validation 400s | `Router({ mergeParams: true })`                            |
| `/:id` mounted before a static path     | `/effective` reaches the item router as an id     | Statics first                                              |
| Guard written inline in `index.ts`      | "defines no functions in index.ts"                | Move it to `middleware.ts`                                 |
| `z.string()...` in a controller         | "builds Zod schemas only in schemas.ts"           | Export the schema from `schemas.ts`                        |
| A route without `requirePermission`     | Any signed-in caller gets through                 | Add the permission the route's docs name                   |
| Moving a folder, fixing imports by hand | A parent still imports the old router; routes 404 | Re-check every parent `index.ts`, then `npm run test:unit` |

A new route also needs an OpenAPI path (`packages/zeteo/openapi/`; `npm run openapi:build` and
commit the bundle), the area's `docs/<area>.md`, and, for a new error code, `docs/errors.md`.

Related: `backend` (validation, errors, auth, db, runtime), `outbox` (transactions and audit).

## Idempotency and If-Match

Every `POST` puts `idempotent` (`middleware/idempotency.ts`) after its body parser (`idempotentStream` for a streamed response, `idempotentRawBody` for a body the handler reads itself); an update (`PATCH`, `PUT`, `DELETE`) puts `ifMatch(getHandler, version?, { lockOn? })` after its guards and parser, and the resource's `GET` takes `withEtag`/`withEtagOf(version)`. `conventions/conditionalRequests.unit.test.ts` fails for a route that has neither the middleware nor an entry (with the reason) in its exempt lists; the OpenAPI operation needs `IdempotencyKeyParam` or `IfMatchParam` with a `412`, or `ETagHeader` on a GET.
