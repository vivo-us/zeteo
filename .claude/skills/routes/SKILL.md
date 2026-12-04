---
name: routes
description: Route layout standards for this service's Express routers (src/routes). Use when adding, moving, renaming or reviewing a route, router, controller, route schema or route-local middleware; when deciding where a new endpoint's files go, where requireAuth is mounted or what order to register routes in; or when routeLayout.unit.test.ts fails.
paths:
  - packages/zeteo/src/routes/**
---

# Route Layout

The folder tree under `src/routes` mirrors the URL, one folder per segment, and every folder has the
same files (standards 5.2). `src/tests/conventions/routeLayout.unit.test.ts` enforces the mechanical
rules; registration order and where `requireAuth` goes are checked in review.

Worked example: the service template in the
[VIVO coding standards](https://github.com/vivo-us/vivo-coding-standards) repository,
`templates/service/packages/exampleo/src/routes/`, and its convention test
`templates/service/packages/exampleo/src/tests/conventions/routeLayout.unit.test.ts`.

## The Tree

`routes/index.ts` is the root. It mounts `/health` (`routes/health/`: `/health`, `/health/live`,
`/health/ready`) and the service's API under `/v1` (`routes/v1/`). Other protocol endpoints
(`well-known/`) stay at the root too. **A new API route goes under `routes/v1/`, public ones
included** (`/v1/status`, never `/status`). A service with a UI mounts the UI's router last and
path-less, so it owns every path the API doesn't.

`routes/v1/index.ts` mounts the API areas, each with its JSON body limit
(`express.json({ limit: "100kb" })` unless a route needs more; standards 5.15). An **area** is one
top-level folder under `routes/v1/`; its tables live in its own Postgres schema (standards 5.4).

`routes/index.ts` mounts `health/` (`GET /health/live` and `GET /health/ready`; readiness answers 503
while the process drains and probes no dependency) and `v1/`. `routes/v1/index.ts` runs
`rateLimitPreAuth`, mounts the public `ui-config` (`GET /v1/ui-config`, the admin UI's settings),
runs `dropCachedIntrospection` on `/me`, then `authenticate` and `rateLimitGeneral` on the whole
`/v1` router, then one router per area: `calendar`, `catalog`, `connections`, `dashboards`,
`export`, `grants`, `identity-keys`, `me`, `principal-limits`, `principals`, `query`, `runs`,
`saved-panels`, `saved-queries`, `sources`, `uploads`. A new public route goes before
`authenticate`, says `security: []` in the OpenAPI and is listed in `PUBLIC` in
`tests/conventions/routeGuards.unit.test.ts`. Outside `routes/`, `app.ts` mounts the MCP router
(`/mcp`, when MCP is on), then `routes`, then `uiRouter()` path-less, then the catch-all
`NotFoundError`.

<!-- project: Zeteo names `requireAuth` `authenticate` (`middleware/auth.ts`: Tereo verifies the
bearer token and sets `req.caller`; controllers read it with `callerOf(req)`); read `requireAuth`
below as `authenticate`. Body parsers sit in each area's or route's `index.ts`, not on
`routes/v1/index.ts`: `express.json({ limit })` (64kb to 1 MB) or `ruleJson("64kb")`
(`middleware/ruleJson.ts`) for a body carrying a row rule. -->

<!-- project: Zeteo's permission constants are the named exports of
`definitions/tereoDeclaration.ts` (`SOURCES_WRITE`, `GRANTS_READ`, `EXPORTS_READ`, ...), not a
`PERMISSIONS` object; `requireAnyPermission([...])` takes alternatives, and every guard is built with
`asGuard` (`middleware/guards.ts`) so `tests/conventions/routeGuards.unit.test.ts` can check each `/v1`
route against the spec's `BearerAuth` scopes. A route whose access depends on the resource uses
`allowOwnerOr(PERM, locate)` (`middleware/uploadOwner.ts`: the permission, or the owner of the upload
source `locate` finds); route-local lookups (`sourceOfGrant`) live in the folder's
`middleware.ts`. -->

## Authentication and Permissions

- **`requireAuth`** (`middleware/auth.ts`) is mounted **once**, never per route:
  - with no public routes, on the `/v1` router itself (`v1Router.use(requireAuth)`);
  - with public routes, those are mounted first, and `requireAuth` goes on the highest router that
    covers no public route: in the template, on the `/v1/projects` mount, after `/v1/status`
    (`templates/service/packages/exampleo/src/routes/v1/index.ts`).
- **`requirePermission(…)`** goes on **every protected route**, in its `index.ts`, naming the
  permission the route needs (`read < write < archive < delete < admin`; each includes the ones
  before it). Use the declaration's constant (`PERMISSIONS.projectsWrite`), not a string literal.
  Resource-dependent routes may authorize in the controller instead, under the conditions in 5.7.
- A public route says so in the OpenAPI spec (`security: []`), which is also where the route
  permissions test learns that it takes no token.

## Files in a Folder

| File                       | Holds                                                                                                           | Never holds                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `index.ts`                 | Exactly one `Router()` and its `router.<verb>/use(…)` calls                                                     | Function definitions (no `=>`, no `function`)      |
| `controllers.ts`           | Handlers: functions that answer the request                                                                     | Routers, route registration                        |
| `schemas.ts`               | Zod schemas and their `z.infer` types                                                                           | Anything else (the only file that calls `z.*`)     |
| `middleware.ts`            | Middleware used only by this folder's routes (ownership or access guards, upload wrappers, archived-row guards) | Middleware several areas share → `src/middleware/` |
| `utils.ts`, `events.ts`, … | Other helpers, if needed                                                                                        | Routes                                             |

A controller or schema shared with a nested route stays in the parent's file; the nested folder
imports it from `../controllers.js` or `../schemas.js` (the template's `project/schemas.ts` imports
`HomepageUrlSchema` from `../schemas.js`).

## `:param` Folders

Every `:param` is its own folder, named for the **singular** of what it addresses, and mounted one
segment at a time:

| URL                                      | Folders                            |
| ---------------------------------------- | ---------------------------------- |
| `/projects/:projectId`                   | `projects/project/`                |
| `/projects/:projectId/members/:memberId` | `projects/project/members/member/` |
| `/entity/:entityType/:entityId`          | `entity/entity-type/entity/`       |
| `/*objectKey`                            | `objects/object/`                  |

- Parent: `router.use("/:projectId", projectRouter)`, a single-segment path, always `use`.
- Item: `Router({ mergeParams: true })`, its own routes at `"/"`.
- Never a `:param` in a verb route (`router.delete("/:userId", …)`) or inside a longer path
  (`router.use("/by-id/:id", …)`).
- Folder names match the URL segment, kebab-case (`signing-keys/`, `read-state/`). The only
  exception is a segment that can't be a folder name: `/.well-known` lives in `well-known/` (a dot
  folder is hidden).

## Registration Order

Within an `index.ts`, most specific first:

1. Path-less middleware: `router.use(guard)`
2. Static paths: sub-routers (`/activity`, `/members`) and actions (`/archive`, `/restore`)
3. `:param` mounts: `router.use("/:id", itemRouter)`, after the statics so `/default` is never an id
4. Generic `/` routes: `GET /`, `POST /`, `PATCH /`, `DELETE /`

HEAD before GET on the same path (Express otherwise answers HEAD with the GET handler).

- `dropCachedIntrospection` runs on `/v1/me` before `authenticate`: `/v1/me` answers what the caller
  may do now, so it drops the cached token introspection first.
- `rateLimitPreAuth` runs on all of `/v1` before `authenticate`: it limits per client address, so it
  needs no caller.

<!-- project: Zeteo's model for registration order is `routes/v1/grants/index.ts`: `/effective`, then
`/:grantId`, then `GET /` and `POST /`.

Idempotency and If-Match (standards 5.13 and 5.15; `packages/zeteo/docs/concurrency.md`): every
`POST` puts `idempotent` (`middleware/idempotency.ts`) after its body parser (`idempotentStream` for
a streamed response, `idempotentRawBody` for a body the handler reads itself); an
update (`PATCH`, `PUT`, `DELETE`) puts `ifMatch(getHandler, version?, { lockOn? })`
(`middleware/conditional.ts`) after its guards and parser, and the resource's `GET` takes
`withEtag`/`withEtagOf(version)`.
`tests/conventions/conditionalRequests.unit.test.ts` fails for a route that has neither the middleware
nor an entry (with the reason) in its exempt lists; the OpenAPI operation needs
`IdempotencyKeyParam` or `IfMatchParam` with a `412`, or `ETagHeader` on a `GET`.

A new route also needs the area's `packages/zeteo/docs/<area>.md` and, for a new error code,
`docs/errors.md`. -->

## Example: `/v1/projects`

The template's projects area (`templates/service/packages/exampleo/src/routes/v1/projects/`):
`GET|POST /`, `GET|PATCH /:projectId`, `POST /:projectId/archive` and `/restore`,
`GET /:projectId/activity`.

```
v1/projects/
├── index.ts  controllers.ts  schemas.ts        # list, create
└── project/                                    # /:projectId
    ├── index.ts  controllers.ts  schemas.ts    # get, update, /archive, /restore; ProjectParamsSchema
    └── activity/
        └── index.ts  controllers.ts  schemas.ts
```

`projects/index.ts` mounts `/:projectId` before its `GET /` and `POST /`; `project/index.ts`
mounts `/activity`, then the `/archive` and `/restore` actions, then `GET /` and `PATCH /`, each
with its `requirePermission(PERMISSIONS.…)` and, on a `POST`, the `idempotent` middleware.

There is no `DELETE /:projectId`: a row other rows or audit entries point at is archived, not
deleted. Add a delete route only for rows nothing references.

## Common Mistakes

| Mistake                                    | Symptom                                                             | Fix                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Item router without `mergeParams`          | `req.params.projectId` is `undefined`; validation 400s              | `Router({ mergeParams: true })`                                                                          |
| `/:id` mounted before a static path        | `/default` reaches the item router as an id                         | Statics first                                                                                            |
| Guard written inline in `index.ts`         | `routeLayout.unit.test.ts`: "defines no functions in index.ts"      | Move it to `middleware.ts`                                                                               |
| `z.guid().safeParse(id)` in a controller   | "builds Zod schemas only in schemas.ts"                             | Export the schema from `schemas.ts`                                                                      |
| `requireAuth` on a single route            | Inconsistent 401s; the generated permissions test flags it          | Mount it once, on the router above                                                                       |
| `requireAuth` on `/v1` with a public route | The public route answers 401                                        | Mount the public route first, and `requireAuth` on the routers that cover no public route                |
| A public route outside `/v1` (`/status`)   | An unversioned API; the UI's reserved prefixes miss it              | Move it under `routes/v1/`                                                                               |
| A route without `requirePermission`        | Any signed-in caller gets through; the route permissions test fails | Add the permission the spec names                                                                        |
| Moving a folder and hand-fixing imports    | A parent still imports the old (now leaf) router; routes 404        | Re-check every parent `index.ts` import after a move, then run `npm run test:unit` and the route's tests |

Related: `backend` (validation, errors, auth, db, runtime), `outbox` (transactions), `openapi`
(spec paths for new routes), `test`.
