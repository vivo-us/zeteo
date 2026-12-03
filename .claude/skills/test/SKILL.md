---
name: test
description: Testing patterns for Zeteo — the Vitest suite (unit and int projects), where each test goes, tags and the 800-line cap, integration tests against a real server with Postgres, Redis and a SQL Server fixture, running each query test on both engines, UI tests and the end-to-end run. Use when writing tests, deciding where a test goes, running the suite, or debugging test failures.
paths:
  - packages/zeteo/src/tests/**
  - packages/zeteo/vitest.config.ts
  - packages/zeteo-ui/src/**/*.test.tsx
---

# Testing Patterns

Tests use **Vitest**. `packages/zeteo/src/tests/` mirrors `src/`, so a source path tells you which test
covers it and a test's path tells you what it covers. The full rules, with a "where does my test go" list,
are in `packages/zeteo/src/tests/README.md`, enforced by `conventions/testLayout.unit.test.ts`. Other
packages with tests: `packages/zeteo-sdk` (with type tests, `test:types`), `packages/zeteo-ui`, and `packages/zeteo-e2e`.

## Projects

| Project | Files             | Needs                                                                          |
| ------- | ----------------- | ------------------------------------------------------------------------------ |
| `unit`  | `*.unit.test.ts`  | Nothing: no server, database, Redis or network; files run in parallel          |
| `int`   | other `*.test.ts` | Postgres, Redis, SQL Server and **one real server** (started by `globalSetup`) |

`int` files run serially (one server and database) in no promised order. There is no type-test project.

## Where Does My Test Go?

Filename form: `<base>[.<aspect>][.<method>][.unit].test.ts`, `<base>` named for the source file or router
folder.

| Changing                            | Test                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------- |
| a route                             | `routes/<URL path>/<folder>.test.ts` (`routes/v1/sources/sources.test.ts`) |
| the root router (`routes/index.ts`) | `routes/routes.<aspect>.test.ts`                                           |
| an entry point                      | `index.test.ts`, `app.test.ts`                                             |
| a Zod schema                        | `<base>.validation.unit.test.ts`, one `it.each` table                      |
| a util or module                    | `utils/<name>.unit.test.ts` (pure) or `.test.ts` (database, Redis)         |
| a job                               | `jobs/<job>.test.ts`                                                       |
| a sequence across routes            | `flows/<area>/<flow>.test.ts`                                              |
| the repo's own conventions          | `conventions/<name>.unit.test.ts`                                          |

Aspects (list in `setup/tags.ts`): `validation`, `permissions`, `races`, `audit`, `limits`, `errors`, plus
zeteo's own such as `leak`, `injection`, `property`, `postgres`, `mssql`, `calc`, `relative`, `measures`,
`metrics`, `rowRules`, `calendar`, `files`, `sheets`. A file without an aspect holds the main behaviour. A test
that exercises one route belongs to that route. `setup/`, `support/` (`support/pure/` for helpers a `.unit`
file may import) and `fixtures/` are not tests.

## Tags and the Size Cap

- Every file starts with `// @module-tag` lines, one per line (several on one line silently drop all but the
  first): the tier (`unit` or `int`, matching the filename), then the primary area (the one its path maps to
  in `AREA_BY_PATH` in `setup/tags.ts`), then optional detail tags (`race`, `job`, `security`, `slow`).
  `npx vitest --list-tags` lists them.
- **800 lines at most** per `.ts` file under `src/tests`. Split by aspect, then by method; a file that still
  can't fit is listed in `conventions/oversize.ts` with a ceiling and a reason.

## Running Tests

From `packages/zeteo` (run the long ones in the background):

```sh
npm run test:unit                                      # unit project; nothing needed
npx vitest run --project unit <path>                   # one unit file
npx vitest run --project int <path>                    # one int file; needs the services below
npm run test:int                                       # the whole int project
npm run test:local -- --tags-filter "platform"         # any tag expression, both projects
npx vitest run --project int -t "(azure-sql)"          # one engine's part; "(postgres)" for the other
npm test                                               # docker/test/run.sh: sharded, isolated Docker stacks
```

For `int`, run `docker compose up -d postgres redis mssql` at the root first (host ports 5462 / 6409 / 1463).
`docker/test/run.sh` needs only Docker and splits the suite into `TEST_SHARDS` stacks (default 4, named
`<TEST_STACK_PREFIX>-<n>`, default `zeteo-test`; set the prefix so worktrees can run at once);
`npm run test:logs` and `npm run test:clean` follow and remove those stacks. Run the focused tests while
working; the full suite runs in CI or once at the end. Other packages: `npm test` in `packages/zeteo-ui`,
`npm run test:unit` in `packages/zeteo-sdk`.

## Setup

- `int` uses `<db>_test` (derived from `DATABASE_URL`) and Redis db 1, never the dev data.
  `TEST_DATABASE_URL`, `TEST_REDIS_URL`, `TEST_MSSQL_URL` and `TEST_PORT` (default 4201) move it, so two
  worktrees can run side by side. It needs `packages/zeteo/.env`.
- `globalSetup` migrates the test database, starts one server, and recreates the `zeteo_fixture` database on
  Postgres and on SQL Server from `fixtures/<engine>/sales.sql` (and `probe.sql`). It fails at once, saying
  how to start it, when SQL Server is down. A change to one engine's fixture is made to the other too.
- Query and export suites run once per engine through `describeEachEngine` (`support/engines.ts`), each
  `describe` named `<name> (postgres)` or `<name> (azure-sql)`, expecting the same rows from both. An export
  with no `orderBy` is compared as a set.

## Auth in Tests

The int suite runs against a real Tereo (the released image, `docker/test/tereo`: one per shard in
`docker/test/`, and for a local run `globalSetup` starts it itself on first use, port 4231, compose project
`zeteo-test-tereo`; override with `TEST_TEREO_PORT` / `TEST_TEREO_PROJECT`; `npm run test:tereo:up|down` in
`packages/zeteo`). Tokens are Tereo's:

- `serviceCaller(permissions)` (`support/callers.ts`) is the default caller: a service account of its own
  with a custom role holding exactly those permissions, token from `client_credentials`; returns `{ token, userId }`.
  `sharedCaller`/`sharedToken` are one per permission set per file, for callers whose identity does not matter
  (`writeToken()`, `grantsWriteToken()` and the other support helpers use them; they are async).
- `humanCaller(permissions)` signs a real user in. Only a human has groups and reporting lines, and only a human
  may use MCP (`mcpCaller` in `support/mcp.ts`, through the connector login client): use one only for those.
- Seed what zeteo reads from Tereo through its admin API (`support/tereo.ts`): `createUser`, `createGroup`,
  `addMembers`, `setReportsTo`, `deactivateUser`, `createOrganization`. Tereo cannot delete users or groups: a
  principal that is gone is an id never created (`absentId()`).
- The one seam is `TEST_HOOKS` in the test server: audit entries stay in the outbox, and `failTestReports`
  (`support/hierarchy.ts`) makes a user's reporting lines read as unavailable or too large. Never stub the auth
  middleware or mock Tereo.

## Side Effects

- **Audit**: a change runs in `withTransaction` (`utils/transaction.ts`) and writes entries to `core.outbox`. One
  test per mutation asserts its audit entry, in the main file or its `.audit` file; a rolled-back mutation
  leaves none. Nothing calls Tereo over the network inside `withTransaction`.
- **Jobs**: call the job's exported function directly, then check the rows (`jobs/<job>.test.ts`).
- **Leaks**: what a caller may not see must fail exactly like what does not exist
  (`not_found_or_not_accessible`); the `.leak` and `.injection` files pin this.

## Writing Tests

- Test through HTTP against the running server for anything a route does (`support/http.ts`: `fetchJson`,
  `BASE_URL`).
- Table-driven cases with `it.each`; one case per behaviour; assert the error code and its fields.
- Validation lives in `.validation.unit` tables against the route's exported Zod schema, with one 400 case in
  the route's `int` file proving the schema is wired in. The root router test walks every route for 401 and
  403; per-route files test only route-specific rules (`.permissions`).
- Name a test for the behaviour: `it("returns 409 when the slug is taken")`. Use unique names (the database
  persists across runs) and clean up in `afterAll`.
- Remove a duplicate from the more expensive tier and list it in the commit message.

## UI and End-to-End Tests

- `packages/zeteo-ui`: Vitest + Testing Library in jsdom; files sit next to what they test
  (`<Name>.test.tsx`), helpers in `src/test/` (`render.tsx`, `authMock.ts`, ...). Query by role and accessible
  name, act with `userEvent`, mock the network at the axios boundary.
- `packages/zeteo-e2e`: a workspace run by `npm run test:e2e` (and by CI's `e2e` job) with a released Tereo
  image, zeteo and its migrate image built from the checkout and a TLS source Postgres;
  `npm run test:e2e -- --browser` runs only the Playwright test of the admin UI. It uses the compose project `zeteo-e2e`: run it only when told to, and never touch that
  project, `zeteo-demo*` or `zeteo-local`. See `packages/zeteo-e2e/README.md`.

## DO

- Put each test where the layout says, with its tags first; keep every file at 800 lines or fewer
- Test route-specific authorization and 404 for unknown **and unreadable** ids
- Assert the audit entry for new mutations
- Run anything over 30 seconds in the background

## DON'T

- Don't mock the database, Redis or auth: `int` hits the real ones
- Don't import `utils/db/`, `utils/redis.ts`, the entry points, `setup/` (except `setup/tags.ts`) or non-pure
  `support/` in a `.unit` file
- Don't name a file after a bug or ticket, or invent an aspect
- Don't assume a clean database or rely on another file's state
- Don't forget `.js` on relative imports; sort imports like source files
