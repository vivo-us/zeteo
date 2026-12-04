---
name: dev
description: Zeteo dev command reference. Use when installing, building, starting the project locally, managing the Docker stack, running tests, running Prisma (generate, migrations), or running the pre-PR checks (format, import order, lint, types, licenses, package contents, version plan).
---

# Zeteo Dev Commands

A service repository: the server `zeteo` (`packages/zeteo`, port 4201, a worker's probes on
4202), its SDK `@zeteo-io/sdk` (`packages/zeteo-sdk`, published to npm), the admin UI `zeteo-ui`
(`packages/zeteo-ui`, dev server on 4200) and the end-to-end suite `zeteo-e2e`
(`packages/zeteo-e2e`, against a released Tereo). `charts/zeteo` is the Helm chart, and
`local-instance/` is the instance a person runs to try Zeteo. There is no project CLI.

Everything is a root npm script, an Nx target from a package's `project.json` or `package.json`,
Docker Compose, or Prisma run inside the service package. Commands say which directory they run
from; "root" is the repository root.

## Setup

```sh
fnm use            # or nvm use; reads .nvmrc (Node 26 for development)
npm ci
```

`engines.node` is pinned to the LTS major for a service (`26.x.x`) and a minimum for a library
(`>=22`); a library's code uses no API newer than that minimum.

## Root Scripts

Every repository has these (standards 4.2, 4.6, 7.1):

| Script                                | Runs                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `format` / `format:check`             | Prettier                                                                                            |
| `sort-imports` / `sort-imports:check` | `scripts/sort-imports.ts`: single-line imports longest first, then multi-line                       |
| `lint`                                | ESLint                                                                                              |
| `check`                               | `nx run-many -t check` (`tsc --noEmit` per package) and `tsc -p tsconfig.scripts.json`              |
| `license:check`                       | Production dependencies against the license allowlist                                               |
| `build`                               | `nx run-many -t build`                                                                              |
| `test:unit`                           | The `unit` test project(s)                                                                          |
| `test:types`                          | Type tests (`*.test-d.ts`) of the published packages                                                |
| `pack:check`                          | What `npm pack` would ship for each published package, its exports and dependencies (after `build`) |
| `readme:check`                        | Type-checks and runs every ` ```ts ` block in the published packages' READMEs (after `build`)       |
| `version-plan`                        | `nx release plan`: writes a file under `.nx/version-plans/`                                         |

| Script                | Runs                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `test:e2e`            | The end-to-end run in `packages/zeteo-e2e` against a released Tereo (Docker); `-- --browser` runs only the Playwright test |
| `test:local-instance` | Node's test runner over `local-instance/demo/*.test.ts`                                                                    |

<!-- project: Zeteo has no root `test:int`, `test:stack:up`/`test:stack:down`, `prisma:generate`,
`openapi:check`, `helm:lint` or `docker:smoke`: the Prisma client is the `zeteo:generate` Nx target
(`npm run db:generate` in `packages/zeteo`), the integration suite and the test Tereo are scripts of
`packages/zeteo` (below), and CI runs the OpenAPI bundle check, the chart lint and the image smoke
test as inline steps. -->

The scripts in `scripts/` are TypeScript run directly by Node (`node scripts/<name>.ts`): no
`tsx`, no build. The shared ones (`sort-imports.ts`, `check-licenses.ts`, `check-pack.ts`,
`check-readme-examples.ts`, `release-versions.ts`) are identical copies of the standards
repository's `shared/scripts/`; a change goes there first (standards 4.7). Sort specific files with
`node scripts/sort-imports.ts <path>...`.

## Nx Targets

Run with `npx nx run <project>:<target>`, or across projects with `npx nx run-many -t <target>`.

| Project         | Targets                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `zeteo`         | `generate` (Prisma client), `build`, `check`, `openapi:lint`, `dev`, `test`, `test:unit`, `test:int`, `test:docker`, `docker`, `clean` |
| `@zeteo-io/sdk` | `build`, `check`, `test:unit`, `test:types`, `clean`                                                                                   |
| `zeteo-ui`      | `build` (the app and the MCP card), `check` (types and the reserved-route check), `dev`, `test:unit`, `clean`                          |

`zeteo-e2e` has the package scripts `e2e`, `e2e:browser`, `check` and `clean`.

## Before Creating a PR

CI runs each of these as its own step and fails on any (standards 8):

```sh
npm run format:check && npm run sort-imports:check && npm run lint && npm run check \
  && npm run license:check && npm run build && npm run test:unit && npm run test:types \
  && npm run pack:check && npm run readme:check
```

CI (`.github/workflows/ci.yml`) runs `npx nx run-many -t generate` first; after `lint`, `npm run
openapi:build -w zeteo` and a `git diff --exit-code` of `packages/zeteo/openapi/bundled-openapi.yaml`;
after the type tests, `npm run test:local-instance`, then `npx nx run zeteo:test:docker` (the int
suite in isolated Docker stacks, `TEST_SHARDS=2`) and a smoke test of the image
(`docker compose -p smoke up --build`, then `/health/ready`). Separate jobs run `npm run test:e2e`
and `helm lint --strict` on `charts/zeteo` with each `charts/zeteo/ci/*-values.yaml`. If you changed
the OpenAPI sources, run `npm run openapi:build` in `packages/zeteo` and commit the bundle.

`npm run format` and `npm run sort-imports` fix what their checks report. Run the focused tests for
what you changed; CI runs the full suite.

A change to a released package needs a version plan: `npm run version-plan`, then commit the file in
`.nx/version-plans/`. A breaking change is `major`, also before 1.0. The PR description comes from
the `pr-description` skill.

A plan is needed for a change to `zeteo` or `zeteo-ui` (the `core` group, which versions the image
and chart) or to `@zeteo-io/sdk` (the `sdk` group). Before 1.0 a bump shifts down a level.

## Running Tests

- Unit tests need no `.env`, database, Redis or server.
- While working, run the focused tests (one file, or a tag expression); the full suite runs in CI,
  or once at the end.
- Details: the `test` skill.

```sh
npm run test:unit                                    # root: every unit project
npm run test:types                                   # root: the SDK's type tests
npx vitest run --project unit <path>                 # packages/zeteo: one unit file
npx vitest run --project int <path>                  # packages/zeteo: one int file
npm run test:int                                     # packages/zeteo: the whole int project
npm run test:local -- --tags-filter "<expr>"         # packages/zeteo: a tag expression, both projects
npm test                                             # packages/zeteo: docker/test/run.sh, sharded Docker stacks
```

<!-- project: Zeteo has no `docker-compose.test.yml`. A local `int` run uses the dev compose's
Postgres, Redis and SQL Server (`docker compose up -d postgres redis mssql`, root; host ports 5462 /
6409 / 1463) and `packages/zeteo/.env`, with the test database `<db>_test` and Redis db 1, never the
dev data; `globalSetup` starts the released Tereo image itself on first use (port 4231, compose
project `zeteo-test-tereo`; `npm run test:tereo:up|down` in `packages/zeteo`). Overrides:
`TEST_DATABASE_URL`, `TEST_REDIS_URL`, `TEST_MSSQL_URL`, `TEST_PORT` (default 4201),
`TEST_TEREO_PORT`, `TEST_TEREO_PROJECT`. `npm test` (`docker/test/run.sh`) needs only Docker and
splits the suite into `TEST_SHARDS` stacks (default 4); it is slow, so run it in the background.
`npm test` in `packages/zeteo-ui` runs the UI's tests. -->

## Starting Development (services)

```sh
docker compose up -d postgres redis                      # host ports 5462 / 6409
docker compose up -d mssql                               # only for the Azure SQL tests, host port 1463
cp packages/zeteo/.env.example packages/zeteo/.env       # then set ZETEO_MASTER_KEY and CURSOR_KEYS (generators in the file)
cd packages/zeteo
npm run db:generate && npm run db:migrate:deploy
npm run dev                                              # http://localhost:4201
```

For uploads also run `docker compose up -d uploads-reader` and set `UPLOADS_READER_URL` (the
comment in `docker-compose.yml` has the value). The admin UI: `npm run dev` in `packages/zeteo-ui`
(port 4200, forwarding `/v1` and `/ui-config.json` to Zeteo; see
`packages/zeteo/docs/admin-ui.md`). `docker compose up` builds the image, runs `migrate`, then Zeteo
on `http://localhost:4201`, with no `.env`. Host ports move with `ZETEO_POSTGRES_PORT`,
`ZETEO_REDIS_PORT`, `ZETEO_MSSQL_PORT` and `ZETEO_PORT`. There is no Tereo in this compose file:
point `packages/zeteo/.env`'s `TEREO_URL` and credentials at one (the test Tereo,
`npm run test:tereo:up` in `packages/zeteo`, or `local-instance/start.sh`).

## After Prisma Schema Changes (services)

1. Edit `prisma/schema.prisma`.
2. `npm run db:migrate -- --name <what_changed>`: creates the migration without applying it.
3. Edit the generated SQL only where Prisma can't express something: append raw SQL for range
   partitioning, partial/opclass indexes and CHECK constraints. On a partitioned table delete the
   PK-reset statement Prisma emits, only that statement.
4. `npm run db:migrate:deploy`, then regenerate the client if it didn't. The test setup migrates
   the test database on the next run.

## After Changing Permissions, Roles or Event Types (services)

Regenerate the Tereo provisioning document (`npm run tereo:provisioning`) and commit it with the
source; a unit test fails when it is stale. Restart the test stack's Tereo so it applies it.

<!-- project: In Zeteo, run it in `packages/zeteo` and commit `tereo-provisioning.json`; the test
Tereo reads it at start, so restart it with `npm run test:tereo:down && npm run test:tereo:up`. -->

## Docker (services)

| Command                                     | Purpose                                                 |
| ------------------------------------------- | ------------------------------------------------------- |
| `docker compose up -d postgres redis tereo` | Backing services for `npm run dev`                      |
| `docker compose up --build`                 | The whole stack, built from source                      |
| `docker compose logs -f zeteo`              | Tail the service                                        |
| `docker compose down`                       | Stop, keep data                                         |
| `docker compose down -v`                    | Stop **and delete** the database and volumes; ask first |

<!-- project: Zeteo's `docker-compose.yml` has no `tereo` service (backing services are
`docker compose up -d postgres redis`, plus `mssql` and `uploads-reader` when needed), and the
service is `zeteo` (`docker compose logs -f zeteo`). -->

## Troubleshooting

- `pack:check` or `readme:check` says `dist/…` is missing → `npm run build` first.
- `license:check` fails on a new dependency → pick another, or get a maintainer's approval and add
  it to `license-exceptions.json` and `NOTICE`.
- An engine warning on install → use the Node version in `.nvmrc`.
- (services) `.env not found` from vitest → copy `.env.example` to `.env` in the service package.
- (services) `EADDRINUSE` in tests → a dev server or the compose stack holds the test port.
- (services) Missing model or field types → regenerate the Prisma client.

- `int` fails at once about SQL Server → `docker compose up -d mssql` (amd64; emulated on Apple
  Silicon).
- `EADDRINUSE` in tests → a dev server holds `TEST_PORT` (default 4201); stop it or set `TEST_PORT`.
- Missing Prisma model types → `npm run db:generate` in `packages/zeteo`.

<!-- project: Zeteo's local stacks hold the user's data: never touch the compose projects
`zeteo-e2e`, `zeteo-demo*` or `zeteo-local` (`local-instance/`), and never run
`local-instance/start.sh reset`. Zeteo uses Tereo's released image and npm packages only: never
build Tereo from source. Never use `git stash` here (its refs are shared across worktrees). After
changing `src/mcp/reference.ts`, run `npm run plugin:reference` in `packages/zeteo` and commit the
generated `reference.md` files under `plugins/zeteo/` with it. -->

## Prisma and Destructive Database Commands (services)

Prisma detects when an AI agent runs it and refuses destructive commands (`prisma migrate reset`,
`prisma db push --force-reset`, `prisma db push --accept-data-loss`) with a message telling the
agent to stop and ask. The override is the `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION` env var.

**Never set that variable on your own judgment, and never work around the guard**: no
`DROP SCHEMA` through `psql`, no `docker compose down -v` to get the same effect. Stop and tell the
user the exact command, why you want it, that it irreversibly destroys the data, and which database
it would hit (dev or test). Only if the user then explicitly consents in their own reply may the
command be rerun with the variable set, as Prisma's message describes.

## DO

- Run the CI checks before pushing
- Add a version plan for every changed released package
- (services) Run Prisma and vitest from the service package; generate migrations with
  `--create-only` and review the SQL before applying

## DON'T

- Don't publish by hand: releases go through the version-bump PR and `publish.yml`
- Don't edit a shared script in `scripts/` here; change it in the standards repository
- (services) Don't point tests at the dev database
- (services) Don't run `prisma migrate reset`, `db push --force-reset` or `docker compose down -v`
  without the user's say-so
