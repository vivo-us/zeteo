---
name: dev
description: Zeteo dev command reference. Use when installing, building, starting the project locally, managing the Docker stack, running tests, running Prisma (generate, migrations), or running the pre-PR checks (format, import order, lint, types, version plan).
---

# Zeteo Dev Commands

The repository holds four npm workspaces: `packages/zeteo` (the service, port 4201), `packages/zeteo-ui`
(the admin UI, Vite dev server on port 4200), `packages/zeteo-sdk` (`@zeteo-io/sdk`, the TypeScript client,
published to npm) and `packages/zeteo-e2e` (the end-to-end suite against a real Tereo, run in CI's `e2e`
job). `charts/zeteo` is the Helm chart, and `local-instance/` is the instance a person runs to try Zeteo. There is no project CLI.

Everything is a root npm script, an Nx target from a package's `project.json`, Docker Compose, or Prisma run
inside `packages/zeteo`. Commands say which directory they run from; "root" is the repository root.

Zeteo is being brought up to the VIVO standards (issue #41); this file describes what exists today. The
standard scripts it lacks (`license:check`, `test:types`, `pack:check`, `readme:check`, `test:stack:up`, a
root `build` and `test:unit`) are not here yet.

## Setup

```sh
nvm use            # reads .nvmrc (Node 26)
npm ci
```

`engines.node` is `26.x.x` (the SDK alone allows `>=22`).

## Root Scripts

| Script                                | Runs                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `format` / `format:check`             | Prettier over the whole repository (`.prettierignore` lists the exceptions)                   |
| `sort-imports` / `sort-imports:check` | `scripts/sort-imports.ts` (run by `node`): single-line imports longest first, then multi-line |
| `lint`                                | ESLint, then each workspace's own `lint` (zeteo-ui)                                           |
| `check`                               | `nx run-many -t check` (`tsc --noEmit` per package; zeteo-ui also checks its routes)          |
| `test:e2e`                            | `packages/zeteo-e2e/run.sh`: the end-to-end run against a released Tereo (Docker; CI runs it) |
| `test:local-instance`                 | Node's test runner over `local-instance/demo/*.test.ts`                                       |
| `version-plan`                        | `nx release plan`: writes a file under `.nx/version-plans/`                                   |

Build and unit-test through Nx or from the package.

## Nx Targets

Run with `npx nx run <project>:<target>`, or across projects with `npx nx run-many -t <target>`.

| Project         | Targets                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `zeteo`         | `generate` (Prisma client), `build`, `check`, `openapi:lint`, `dev`, `test:unit`, `test:int`, `test:docker`, `docker`, `clean` |
| `zeteo-ui`      | `build` (the app and the MCP card), `check`, `dev`, `test:unit`, `clean`                                                       |
| `@zeteo-io/sdk` | `build`, `check`, `test:unit`, `clean`                                                                                         |

## Before Creating a PR

CI (`.github/workflows/ci.yml`) runs as separate steps: generate the Prisma client, format check, import order
check, lint, license check, OpenAPI lint, type check, build, unit tests (and the SDK's type tests),
`npm run test:local-instance`, the Docker integration tests (`test:docker`) and a smoke test of the image
(`/health/ready`); separate jobs run the e2e suite (`packages/zeteo-e2e`) and `helm lint --strict` on `charts/zeteo`.

```sh
npm run format && npm run sort-imports && npm run lint && npm run check
npx nx run zeteo:generate && npx nx run-many -t openapi:lint,build,test:unit
```

Run the focused tests for what you changed; CI runs the full suite. If you changed the OpenAPI sources, run
`npm run openapi:build` in `packages/zeteo` and commit the bundle `openapi/bundled-openapi.yaml`.

A change to `zeteo` or `zeteo-ui` (release group `core`, which versions the image) or to `@zeteo-io/sdk`
(group `sdk`) needs a version plan: `npm run version-plan`, then commit the file in `.nx/version-plans/`.
Pre-1.0 bumps shift down a level. The PR description comes from the `pr-description` skill.

## Running Tests

- Unit tests need no `.env`, database, Redis or server: `npm run test:unit` in `packages/zeteo`.
- The `int` project needs Postgres, Redis and SQL Server up (`docker compose up -d postgres redis mssql`, root)
  and `packages/zeteo/.env`; it uses `<db>_test` and Redis db 1, never the dev data.
- `npm test` in `packages/zeteo` runs `docker/test/run.sh`: the suite split into `TEST_SHARDS` (default 4)
  isolated Docker stacks that need nothing but Docker. It is slow: run it in the background.
- Overrides: `TEST_DATABASE_URL`, `TEST_REDIS_URL`, `TEST_MSSQL_URL`, `TEST_PORT`.
- Details: the `test` skill.

## Starting Development

```sh
docker compose up -d postgres redis                      # host ports 5462 / 6409
docker compose up -d mssql                               # only for the Azure SQL tests, host port 1463
cp packages/zeteo/.env.example packages/zeteo/.env       # then set ZETEO_MASTER_KEY (generator in the file)
cd packages/zeteo
npx prisma generate && npx prisma migrate deploy         # or npm run db:generate / db:migrate:deploy
npm run dev                                              # http://localhost:4201
```

For uploads also run `docker compose up -d uploads-reader` and set `UPLOADS_READER_URL` (the comment in
`docker-compose.yml` has the value). The admin UI: `npm run dev` in `packages/zeteo-ui` (port 4200, forwards
`/v1` and `/ui-config.json` to zeteo; see `packages/zeteo/docs/admin-ui.md`). `docker compose up` builds the
image, runs `migrate`, then zeteo on `http://localhost:4201`, with no `.env`. Host ports move with
`ZETEO_POSTGRES_PORT`, `ZETEO_REDIS_PORT`, `ZETEO_MSSQL_PORT` and `ZETEO_PORT`. There is no Tereo in this
compose file: point `packages/zeteo/.env`'s `TEREO_URL` and credentials at one (the test Tereo, `npm run test:tereo:up` in
`packages/zeteo`, or `local-instance/start.sh`). The int suite starts its own Tereo (`docker/test/tereo`, a released image) on
first run.

## After Prisma Schema Changes

1. Edit `packages/zeteo/prisma/schema.prisma`.
2. `npm run db:migrate -- --name <what_changed>` (`prisma migrate dev --create-only`): creates the migration
   without applying it.
3. Edit the generated SQL only where Prisma can't express something (partial indexes, CHECK constraints).
4. `npm run db:migrate:deploy`, then `npm run db:generate` if the client is stale.

## After Changing Permissions, Roles or Event Types

Run `npm run tereo:provisioning` in `packages/zeteo` and commit `tereo-provisioning.json` with the source.
After changing `src/mcp/reference.ts`, run `npm run plugin:reference` and commit the generated `reference.md`
files under `plugins/zeteo/` with it.

## Docker

| Command                               | Purpose                                    |
| ------------------------------------- | ------------------------------------------ |
| `docker compose up -d postgres redis` | Backing services for `npm run dev`         |
| `docker compose up`                   | Migrate, then zeteo, built from source     |
| `docker compose logs -f zeteo`        | Tail the service                           |
| `docker compose down`                 | Stop, keep data                            |
| `docker compose down -v`              | Stop **and delete** the volumes; ask first |

Never touch the compose projects `zeteo-e2e`, `zeteo-demo*` or `zeteo-local` (`local-instance/`): they hold the
user's data. Never `local-instance/start.sh reset`.

## Troubleshooting

- An engine warning on install: use the Node version in `.nvmrc`.
- `.env not found` from the `int` project: copy `.env.example` to `.env` in `packages/zeteo`.
- `EADDRINUSE` in tests: a dev server holds `TEST_PORT` (default 4201); stop it or set `TEST_PORT`.
- `int` fails at once about SQL Server: `docker compose up -d mssql` (amd64; emulated on Apple Silicon).
- Missing Prisma model types: `npm run db:generate`.

## Prisma and Destructive Database Commands

Prisma detects an AI agent and refuses `prisma migrate reset`, `db push --force-reset` and
`db push --accept-data-loss`. The override is `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`.

**Never set it on your own judgment, and never work around the guard** (no `DROP SCHEMA` through `psql`, no
`docker compose down -v`). Stop and tell the user the exact command, why, that it irreversibly destroys data,
and which database it would hit. Only if the user consents in their own reply may it be rerun.

## DO

- Run the CI checks before pushing; add a version plan for every changed released package
- Run Prisma and vitest from `packages/zeteo`; generate migrations with `--create-only` and review the SQL
- Run anything that may take over 30 seconds (builds, `npm test`, `npm run test:e2e`) in the background

## DON'T

- Don't publish by hand: releases go through the version-bump PR and `publish.yml`
- Don't use `git stash` (its refs are shared across worktrees)
- Don't point tests at the dev database; don't run `prisma migrate reset` or `docker compose down -v`
  without the user's say-so
- Don't build Tereo from source: use its released image and npm packages
