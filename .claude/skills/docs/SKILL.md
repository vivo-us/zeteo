---
name: docs
description: How Zeteo's documentation is written and kept current — the per-area pages in packages/zeteo/docs/, configuration.md (every environment variable) and errors.md (every error code), plus the README, CLAUDE.md, OpenAPI spec and SDK README they sit beside. Use when a change affects routes, behaviour, permissions, env vars, error codes, jobs, the data model, MCP tools, the local stack or the repo's layout, so the docs change in the same PR.
paths:
  - packages/zeteo/src/routes/**
  - packages/zeteo/src/definitions/**
  - packages/zeteo/src/jobs/**
  - packages/zeteo/src/mcp/**
  - packages/zeteo/src/env.ts
  - packages/zeteo/src/utils/errors.ts
  - packages/zeteo/prisma/schema.prisma
  - packages/zeteo/openapi/**
  - packages/zeteo/docs/**
  - packages/zeteo-sdk/src/**
  - docker-compose.yml
  - docker/**
  - local-instance/**
---

# Documentation

Zeteo documents itself in `packages/zeteo/docs/`: one page per area, plus `configuration.md` and
`errors.md`. The pages describe how the service **behaves now**; they change in the same PR as the
code that changes the behaviour.

The pages: `sources.md`, `catalog.md`, `azure-sql.md`, `uploads.md` (and Google Sheets),
`grants.md`, `row-rules.md`, `querying.md`, `export.md`, `saved-queries.md`, `dashboards.md`,
`measures.md`, `calendar.md`, `mcp.md` (and the Claude Code plugin), `admin-ui.md`,
`configuration.md` and `errors.md`. Repo-wide: `docs/code-style.md`, `CONTRIBUTING.md`,
`SECURITY.md`. The SDK has `packages/zeteo-sdk/README.md`, the UI `packages/zeteo-ui/README.md`,
and the local setups `packages/zeteo-e2e/README.md` and `local-instance/README.md`. The README's _Documentation_
section links every page: add a new page there.

## The Pages

### `docs/<area>.md`: one per area

What the area does, its rules, and how the code is organized. Keep to the shape the neighbouring
pages have; typically:

1. **What it is**, then where its code lives (`src/<area>/`, `src/routes/v1/…`).
2. **Routes and permissions**: every route and the permission it needs, with the hierarchy
   (`write` includes `read`).
3. **Behaviour**: rules a caller or maintainer cannot read off a route list: who sees what, what a
   caller who lacks access is told, limits, caches and their lifetimes.
4. **Side effects of a change**: the audit events a mutation writes in its transaction
   (`withTransaction`) and anything that happens after commit.
5. **Jobs**, where the area has one (`src/jobs/`), and why it is safe on several processes.

### `docs/configuration.md`: every environment variable

Variables are read once at start by `src/env.ts` (Zod). Every variable in `env.ts` is in the page
and in `.env.example`, and nothing else is. State a production-only refusal or a cross-variable
rule in the meaning. Variables read by a library are listed by name.

### `docs/errors.md`: the error shape and every code

The body `{ error, error_description, ...details, request_id }`, where errors come from
(`src/utils/errors.ts`, `src/engine/errors.ts`, `src/utils/prismaErrors.ts`), and a status → codes
table. `tests/conventions/errorCodes.unit.test.ts` checks that codes are well formed but does not
read this page, so keep it complete by hand when a code is added.

## What to Update When

| Change                               | Update                                                                                       |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| Route added, changed or removed      | OpenAPI spec (`openapi` skill) and bundle, the area page; SDK and its README if apps call it |
| Permission, role or audit event      | The area page; the Required permissions block; `npm run tereo:provisioning`, committed       |
| Query language, measures, metrics    | `docs/querying.md` or `docs/measures.md`, `src/mcp/reference.ts`, `npm run plugin:reference` |
| MCP tool                             | `docs/mcp.md`, `src/mcp/reference.ts` and the plugin's `reference.md` files                  |
| Error code                           | `docs/errors.md`; the operation's responses                                                  |
| Env variable                         | `docs/configuration.md`, `.env.example`                                                      |
| Prisma model or retention            | The area page; `configuration.md` for a retention period                                     |
| Job                                  | The area page, with why it is safe on several processes                                      |
| Layout or conventions                | Root `CLAUDE.md` layout table and key conventions                                            |
| Local stack, ports, `local-instance` | Root `README.md` _Getting started_, `CLAUDE.md` _Local development_, the relevant README     |
| Admin UI screens                     | `docs/admin-ui.md`, `packages/zeteo-ui/README.md`                                            |
| What works or does not               | Root `README.md` _Current state_ and the overview in `CLAUDE.md`                             |

## Where Things Go

| Doc                            | For                                                                  |
| ------------------------------ | -------------------------------------------------------------------- |
| `README.md` (root)             | People: what it is, packages, getting started, deploy, current state |
| `CLAUDE.md` (root)             | Agents: layout, key conventions, local commands, what not to do      |
| `packages/zeteo/docs/`         | How each area behaves; configuration; errors                         |
| `packages/zeteo/openapi/`      | The API contract, operation by operation                             |
| `packages/zeteo-sdk/README.md` | How apps use the SDK                                                 |
| `src/tests/README.md`          | Test layout, projects, tags and test clients                         |
| `.claude/skills/`              | Task guides                                                          |

The Helm chart has its README (`charts/zeteo/README.md`) and `docs/deployment.md` covers roles
(`ROLE`, the worker), the two images and OpenTelemetry; keep them in step with a change to the
roles, probes, environment variables or images. `docs/superpowers/` (specs and plans) is kept out of version control: never put it in
a commit or a PR.

## Writing Rules

- Describe the code as it is, never a planned feature as existing. When a page no longer matches
  the code, fix the page to match the code; do not copy a stale pattern.
- Only touch the pages a change affects. A rule is stated once: link to the page that owns it.
- No history ("we used to…"), no planning notes, no session notes; the changelog and git history
  keep those.
- Name files, variables, codes and routes in backticks, exactly as the code has them.
- Product names are capitalized in prose (Tereo, Zeteo), lowercase as identifiers (`zeteo`); the
  company is VIVO.
- Markdown is formatted with Prettier like the rest of the repo.
