---
name: test
description: Testing patterns for Zeteo — the Vitest suite (unit, int and type-test projects), where each test goes, tags and the size cap, integration tests against a real server and the released Tereo image with real test-client tokens, side-effect and socket tests, published-package checks, UI and end-to-end tests. Use when writing tests, deciding where a test goes, running the suite, or debugging test failures.
paths:
  - packages/zeteo/src/tests/**
  - packages/zeteo/vitest.config.ts
  - vitest.config.ts
  # project: Zeteo's SDK and UI packages have tests too.
  - packages/zeteo-sdk/src/tests/**
  - packages/zeteo-ui/src/**/*.test.tsx
---

# Testing Patterns

Tests use **Vitest**. `src/tests/` mirrors `src/` in each package, so a source path tells you which
test covers it and a test's path tells you what it covers (standards 5.11, 4.6).

The full rules are in `packages/zeteo/src/tests/README.md`, with a "where does my test go" list,
enforced by `src/tests/conventions/testLayout.unit.test.ts`. Packages with tests: `packages/zeteo`
(`unit` and `int`), `packages/zeteo-sdk` (unit and type tests), `packages/zeteo-ui` (component
tests) and `packages/zeteo-e2e` (the end-to-end run).

<!-- project: Zeteo's `packages/zeteo` has no `types` project (the SDK's `test:types` is its own
Vitest run), and its `int` project also needs SQL Server, for the Azure SQL engine. Query and export
suites run once per engine through `describeEachEngine` (`support/engines.ts`), each `describe` named
`<name> (postgres)` or `<name> (azure-sql)`, expecting the same rows from both; an export with no
`orderBy` is compared as a set. A change to one engine's fixture is made to the other too. -->

## Projects

| Project | Files             | Needs                                                                                         |
| ------- | ----------------- | --------------------------------------------------------------------------------------------- |
| `unit`  | `*.unit.test.ts`  | Nothing: no server, database, Redis, Tereo or network                                         |
| `int`   | other `*.test.ts` | (services) Postgres, Redis, the released Tereo image and **one real server** every file calls |
| `types` | `*.test-d.ts`     | (published packages) Vitest's typecheck; nothing runs                                         |

`int` files run serially (one server and database) in no promised order.

## Where Does My Test Go?

Filename form: `<base>[.<aspect>][.<method>][.unit].test.ts`, `<base>` named for the source file or
router folder. A library's tests are all `.unit`: `src/parseDuration.ts` →
`src/tests/parseDuration.unit.test.ts`.

| Changing (services)                 | Test                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------- |
| a route                             | `routes/<URL path>/<folder>.test.ts` (`routes/v1/projects/project/project.test.ts`) |
| the root router (`routes/index.ts`) | `routes/routes.<aspect>.test.ts`                                                    |
| an entry point                      | `index.test.ts`, `app.test.ts`, `worker.test.ts`                                    |
| a Zod schema                        | `<base>.validation.unit.test.ts`, one `it.each` table                               |
| a util or module                    | `utils/<name>.unit.test.ts` (pure) or `.test.ts` (database, Redis)                  |
| a job                               | `jobs/<job>.test.ts`                                                                |
| the socket server                   | `websocket/index.test.ts`                                                           |
| a sequence across routes            | `flows/<area>/<flow>.test.ts`                                                       |
| the repo's own conventions          | `conventions/<name>.unit.test.ts`                                                   |

Aspects are `validation`, `permissions`, `races`, `audit`, `limits`, `errors`; a file without one
holds the main behaviour. Split by aspect only when the main file nears the cap. A test that
exercises one route belongs to that route even if it sets up state through others. `setup/`,
`support/` (`support/pure/` for helpers a `.unit` file may import) and `fixtures/` are not tests.

## Tags and the Size Cap (services)

- Every file starts with `// @module-tag` lines, one per line: the tier (`unit` or `int`, matching
  the filename), the primary area (the one its path maps to in `setup/tags.ts`), then any other
  area or detail tags (`race`, `job`, `security`, `slow`). `npx vitest --list-tags` lists them.
- **800 lines at most** per `.ts` file under `src/tests`. Split by aspect, then by method; a file
  that still can't fit is listed in `conventions/oversize.ts` with its path, a ceiling and a reason.
- `conventions/testLayout.unit.test.ts` enforces names, tags, the cap and what a `.unit` file may
  import.

Zeteo's areas and the paths they map to are `AREA_BY_PATH` in `setup/tags.ts`. Besides the
standard aspects, Zeteo has its own, listed there: `leak`, `injection`, `property`, `postgres`,
`mssql`, `calc`, `relative`, `measures`, `metrics`, `rowRules`, `calendar`, `files`, `sheets`.

## Running Tests

From `packages/zeteo` unless marked (run the long ones in the background):

```sh
npm run test:unit                                      # unit project; nothing needed
npm run test:types                                     # root: the SDK's type tests
npx vitest run --project unit <path>                   # one unit file
npx vitest run --project int <path>                    # one int file; needs the services below
npm run test:int                                       # the whole int project
npm run test:local -- --tags-filter "platform"         # any tag expression, both projects
npx vitest run --project int -t "(azure-sql)"          # one engine's part; "(postgres)" for the other
npm test                                               # docker/test/run.sh: sharded, isolated Docker stacks
```

`docker/test/run.sh` needs only Docker and splits the suite into `TEST_SHARDS` stacks (default 4,
named `<TEST_STACK_PREFIX>-<n>`, default `zeteo-test`; set the prefix so worktrees can run at once);
`npm run test:logs` and `npm run test:clean` follow and remove those stacks. Other packages:
`npm test` in `packages/zeteo-ui`, `npm run test:unit` in `packages/zeteo-sdk`.

During work, run the focused tests (the file, or a tag expression); CI runs the full suite.

## Setup (services)

- `int` runs against a test stack (`docker-compose.test.yml`): Postgres with a **test database**,
  Redis (db 1) and the **released Tereo image**, provisioned with the service's document and a
  test-only one. Never the dev database. `TEST_DATABASE_URL`, `TEST_REDIS_URL`, `TEST_TEREO_URL`
  and `TEST_PORT` move it, so two worktrees can run side by side.
- `globalSetup` migrates the test database, waits for Tereo, and starts the one server with
  `ROLE=all`, so the worker's jobs run during the tests. A test that needs a queue quiet says so.

Zeteo's `int` uses the test database `<db>_test` (derived from `DATABASE_URL`) and Redis db 1 on
the dev compose's Postgres, Redis and SQL Server (`docker compose up -d postgres redis mssql` at the
root; host ports 5462 / 6409 / 1463), and needs `packages/zeteo/.env`; the test server listens on
`TEST_PORT` (default 4201). `globalSetup` migrates the test database, starts the released Tereo image
on first use (`setup/tereoStack.ts`: port 4231, compose project `zeteo-test-tereo`, moved with
`TEST_TEREO_PORT` / `TEST_TEREO_PROJECT`; `npm run test:tereo:up|down`), starts one server and
recreates the `zeteo_fixture` database on Postgres and on SQL Server from
`fixtures/<engine>/sales.sql` (and `probe.sql`); it fails at once, saying how to start it, when SQL
Server is down. `TEST_MSSQL_URL` moves SQL Server.

<!-- project: Zeteo has no `docker-compose.test.yml` and no `TEST_TEREO_URL`: the test Tereo is
`docker/test/tereo` (one per shard under `docker/test/run.sh`), and the test server runs the jobs only
where a test starts them. -->

## Auth in Tests (services)

**There is no test-mode auth.** Every token is a real Tereo token, verified by the same middleware
as production; permissions come from roles that caller really holds. Never hand-craft a token, stub
the auth middleware, mock Tereo, or add a test-only bypass to the service.

- Tereo issues user tokens only through browser sign-in, so tests use **test clients**: a test-only
  provisioning document declares one client per access level (`reader`, `writer`, `archiver`,
  `none`, …), each holding one role, and tests get their tokens with the `client_credentials` grant.
  Each acts as its own service-account user.
- The clients are declared once, in code (`support/pure/testClients.ts`), and the test document is
  generated from them. A new permission level gets a new client.
- `routes/routes.permissions.test.ts` walks every operation in the OpenAPI spec and checks 401
  without a token, 403 for `none`, and that a client holding exactly the operation's permission
  (its security scope) gets through. A new route needs no generic 401/403 test, but does need a
  `.permissions` test for its own rules (organization scope, ownership).

Zeteo's helpers are in `support/callers.ts`. `serviceCaller(permissions)` is the default caller: a
service account of its own with a custom role holding exactly those permissions, its token from
`client_credentials`; it returns `{ token, userId }`. `sharedCaller`/`sharedToken` are one per
permission set per file, for callers whose identity does not matter. `humanCaller(permissions)` signs
a real user in: only a human has groups and reporting lines, and only a human may use MCP
(`mcpCaller` in `support/mcp.ts`), so use one only for those. Seed what Zeteo reads from Tereo through
its admin API (`support/tereo.ts`: `createUser`, `createGroup`, `addMembers`, `setReportsTo`,
`deactivateUser`, `createOrganization`). Tereo cannot delete users or groups: a principal that is gone
is an id never created (`absentId()`). Zeteo is not organization-scoped.

<!-- project: Zeteo's clients are made per test from permissions, not declared as fixed access levels
(the test document, `fixtures/tereo-test-provisioning.json`, declares the login clients the tests sign in through), and there
is no `routes/routes.permissions.test.ts`: `conventions/routeGuards.unit.test.ts` checks each `/v1`
route's guard against the spec's `BearerAuth` scopes, and route files test their own 401/403. The one
seam is `TEST_HOOKS` in the test server: audit entries stay in the outbox (no reaper dispatch), and
`failTestReports` (`support/hierarchy.ts`) makes a user's reporting lines read as unavailable or too
large. -->

## Integration Test Pattern (services)

```typescript
// @module-tag int
// @module-tag projects
import { api } from "../../../support/http.js";
import { describe, expect, it } from "vitest";

describe("POST /v1/projects", () => {
  it("returns 403 without zeteo.projects.write", async () => {
    const res = await api("POST", "/v1/projects", {
      as: "reader",
      body: { name: "x" },
    });

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ error: "forbidden" });
  });
});
```

Errors come back as `{ error, error_description, issues?, request_id }`. The template's
`tests/routes/v1/projects/projects.test.ts` is the full example.

## Side Effects and Sockets (services)

- **Audit and webhooks**: the reaper deletes outbox rows once Tereo has them, so tests read a copy
  that `globalSetup` logs with a trigger (`outboxRowsFor(entityId)` in `support/outboxLog.ts`), and
  compare each row's transaction id with the change's to show it was written in the same
  transaction. One test per mutation (in `.audit` when the main file nears the cap).
- **Atomicity**: a rolled-back mutation leaves no outbox row and sends no socket message.
- **Sockets**: connect with `socket.io-client` and a real test-client token
  (`support/socket.ts`): refused without a valid token, a message after a change, nothing after a
  rolled-back change, a subscription refused without permission, access lost when it is revoked
  (`tests/websocket/index.test.ts`).
- **Jobs**: call the job's exported function directly, then check the rows.

<!-- project: Zeteo writes audit entries only (no webhooks, no sockets), and with `TEST_HOOKS` the
reaper does not dispatch, so rows stay in `core.core_outbox` for a test to read: there is no
`support/outboxLog.ts` trigger or `support/socket.ts`. One test per mutation asserts its audit entry,
in the main file or its `.audit` file; a rolled-back mutation leaves none. What a caller may not see
must fail exactly like what does not exist (`not_found_or_not_accessible`); the `.leak` and
`.injection` files pin this. Test through HTTP with `fetchJson` and `BASE_URL` (`support/http.ts`). -->

## Published Packages

For each package published to npm (standards 4.6):

- **Type tests** (`src/tests/*.test-d.ts`, the `types` project) pin the public types with
  `expectTypeOf`, so a change that widens one to `any` fails.
- **README examples** are code: `npm run readme:check` type-checks every ` ```ts ` block against
  the built package and runs it.
- **Package contents**: `npm run pack:check` checks what `npm pack` would ship (no tests), the
  `exports` map, and that declared dependencies match what the build imports.

## Writing Tests

- Test through the public API (a library's `src/index.ts`, a service's HTTP routes), not private
  helpers, unless a helper has rules of its own worth pinning down.
- Table-driven cases with `it.each`; one case per behaviour.
- Assert the error class and its fields (or the error code), not only that something threw.
- No snapshots for values a reader can't check by eye.
- Name a test for the behaviour: `it("returns 404 for a project in another organization")`.

## UI and End-to-End Tests

<!-- project: Zeteo's UI helpers are in `packages/zeteo-ui/src/test/` (`render.tsx` with
`renderWithProviders`, `authMock.ts`, `searchSelect.ts`, `uiConfig.ts`, `cardHost.ts`), not
`src/testing/`. The end-to-end run is `npm run test:e2e` (CI's `e2e` job): a released Tereo image,
Zeteo and its migrate image built from the checkout, and a TLS source Postgres; the Playwright test of
the admin UI is in `packages/zeteo-e2e/browser/`, and `npm run test:e2e -- --browser` runs only it. It
uses the compose project `zeteo-e2e`: run it only when told to, and never touch that project,
`zeteo-demo*` or `zeteo-local`. See `packages/zeteo-e2e/README.md`. -->

- Vitest + Testing Library (`@testing-library/react`, `@testing-library/user-event`) in jsdom;
  test files sit next to what they test (`<Name>.test.tsx`), setup and render helpers in
  `src/testing/`. Query by role and accessible name, act with `userEvent`, wait with
  `findBy…`/`waitFor`. Mock the network at the axios boundary, never the library components.
- **End-to-end**: `packages/zeteo-e2e`, Playwright driving the real UI against the real stack
  (the service, Postgres, Redis and the released Tereo image): sign-in and each feature's main flow
  (standards 6.6).

## DO

- Put each test where the layout says, with its tags first (services)
- Keep every file at 800 lines or fewer (services)
- Put validation in `.validation.unit` tables against the route's exported Zod schema, with one 400
  case in the route's `int` file proving the schema is wired in
- Test through HTTP against the running server for anything a route does
- Test route-specific authorization (`.permissions`) and 404 for unknown **and unreadable** ids
- Assert the outbox rows for new mutations
- Use unique names and fresh UUIDs: the database persists across runs
- Add type tests and README examples with every new public API of a published package

## DON'T

- Don't mock the database, Redis, Tereo or auth: `int` hits the real ones
- Don't import `utils/db/`, `utils/redis.ts`, the entry points, `setup/` or non-pure `support/` in
  a `.unit` file
- Don't name a file after a bug or ticket, or invent an aspect
- Don't assume a clean database, or rely on another file's state or an idle worker
- Don't point tests at the dev database or run them while the dev server holds the port
- Don't forget `.js` on relative imports in Node packages; sort imports like source files
