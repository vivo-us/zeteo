---
name: docs
description: How this service's documentation is written and kept current — the per-area pages in packages/zeteo/docs/<area>.md, configuration.md (every environment variable) and errors.md (every error code), plus the README, CLAUDE.md, OpenAPI spec and SDK README they sit beside. Use when a change affects routes, behaviour, permissions, event types, env vars, error codes, jobs, the data model, the local stack or the repo's layout, so the docs change in the same PR.
paths:
  - packages/zeteo/src/routes/**
  - packages/zeteo/src/definitions/**
  - packages/zeteo/src/jobs/**
  - packages/zeteo/src/websocket/**
  - packages/zeteo/src/env.ts
  - packages/zeteo/src/utils/errors.ts
  - packages/zeteo/prisma/schema.prisma
  - packages/zeteo/openapi/**
  - packages/zeteo/docs/**
  - packages/zeteo-sdk/src/**
  - docker-compose.yml
  - docker/**
  - charts/**
  # project: Zeteo's MCP tools and local instance are documented too.
  - packages/zeteo/src/mcp/**
  - local-instance/**
---

# Documentation

A service documents itself in `packages/zeteo/docs/` (standards 5.17): one page per area, plus
`configuration.md` and `errors.md`. The pages describe how the service **behaves now**; they change
in the same PR as the code that changes the behaviour.

Worked example: the service template in the
[VIVO coding standards](https://github.com/vivo-us/vivo-coding-standards) repository,
`templates/service/packages/exampleo/docs/`: `projects.md` (an area), `realtime.md` (a
cross-cutting area), `configuration.md` and `errors.md`.

Zeteo's pages: `sources.md`, `catalog.md`, `azure-sql.md`, `uploads.md` (and Google Sheets),
`grants.md`, `row-rules.md`, `querying.md`, `export.md`, `saved-queries.md`, `dashboards.md`,
`measures.md`, `calendar.md`, `mcp.md` (and the Claude Code plugin), `admin-ui.md`, and the
cross-cutting `lists.md`, `concurrency.md` and `deployment.md` (roles, images, telemetry), plus
`configuration.md` and `errors.md`. Repo-wide: `docs/code-style.md`, `CONTRIBUTING.md`,
`SECURITY.md`. The SDK has `packages/zeteo-sdk/README.md`, the UI `packages/zeteo-ui/README.md`,
the local setups `packages/zeteo-e2e/README.md` and `local-instance/README.md`, and the chart
`charts/zeteo/README.md`. The README's _Documentation_ section links every page: add a new page
there.

<!-- project: Zeteo has no webhooks or realtime, so the event-type and socket parts below do not
apply; an area page's side effects are the audit events a mutation writes. Its one partitioned table
is `runs.query_runs` (by month; `docs/querying.md` and `QUERY_RUNS_RETENTION_DAYS`).
`tests/conventions/errorCodes.unit.test.ts` reads every code from the source, checks it is well
formed, maps to a status and is listed in `errors.md`.
Errors also come from `src/engine/errors.ts` (the planner's). Zeteo's own update rules: a change to
the query language, measures or metrics updates `docs/querying.md` or `docs/measures.md` and
`src/mcp/reference.ts`, then `npm run plugin:reference` (commit both); an MCP tool updates
`docs/mcp.md`, `src/mcp/reference.ts` and the plugin's `reference.md` files; an admin UI screen
updates `docs/admin-ui.md` and `packages/zeteo-ui/README.md`; a change to roles, probes,
environment variables or images updates `docs/deployment.md` and the chart's README. Product names
in prose are Zeteo and Tereo. `docs/superpowers/` (specs and plans) is kept out of version control:
never put it in a commit or a PR. -->

## The Pages

### `docs/<area>.md`: one per area

What the area does, its rules, and how the code is organized. Sections, in this order, leaving out
any with nothing to say (`templates/service/packages/exampleo/docs/projects.md`):

1. **`# <Area>`**: one paragraph saying what it is, then where its code lives (`src/routes/v1/…`,
   `openapi/paths/<area>/`).
2. **Routes and permissions**: a table of every route and the permission it needs, and the
   hierarchy that applies (`archive` includes `write`, which includes `read`).
3. **Behaviour**: the rules a caller or maintainer can't read off a route list: organization
   scoping, archive instead of delete, actors, pagination, ETags and `If-Match`, idempotency keys,
   write-only secrets, anything validated after the request (an SSRF-checked URL).
4. **Side effects of a change**: what each mutation writes in its transaction (activity rows, audit
   entries, the webhook event types, realtime hints) and what happens after commit (cache
   invalidation).
5. **Data and retention**: partitioning, retention periods and the variables that set them,
   migration gotchas for this area's tables.
6. **Jobs**: a table of each job, how often it runs, and **why it is safe on many worker pods**
   (`FOR UPDATE SKIP LOCKED`, an advisory lock, a Redis lock with an expiry).

A cross-cutting area (realtime, provisioning) gets a page too, shaped by what a client needs:
`realtime.md` covers connecting, refusals, rooms, messages, client events and how a message is
sent.

### `docs/configuration.md`: every environment variable

- Opens with how settings are read: once at start by `src/env.ts` (Zod), invalid values stop the
  process, empty values count as unset, `.env` read for local runs.
- **Required** variables first, in a table of variable and meaning; then groups (Process, Database,
  Limits, Jobs and retention, Telemetry, the UI's), each a table of variable, default and meaning.
- A default is written as the schema has it; a production-only refusal or a cross-variable rule
  (`TRUST_PROXY=true` refused in production) is stated in the meaning.
- Procedures an operator follows (rotating an encryption key) go next to the variables involved.
- Every variable in `env.ts` is here and in `.env.example`, and nothing else is. Variables read by
  a library itself (`OTEL_*`) are listed by name with where they are read.

### `docs/errors.md`: the error shape and every code

- The one body, `{ error, error_description, issues?, request_id }`, with an example, and what each
  field is for: clients branch on `error`, never on `error_description`; `request_id` matches the
  `X-Request-Id` header and the logs.
- Where errors come from: the classes in `src/utils/errors.ts`, `src/utils/prismaErrors.ts` for
  database errors, a 500 `server_error` for anything else.
- A table of status → codes. `tests/conventions/errorCodes.unit.test.ts` reads every code from the
  source and fails when one is missing here.
- Notes on the codes a client must handle specially: 404 hiding what the caller may not see, 429
  and 503 with `Retry-After`, 412 and how to recover, 409 codes for idempotency keys.

## What to Update When

| Change                                     | Update                                                                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Route added, changed or removed            | The OpenAPI spec (`openapi` skill), the area page's routes table and behaviour; the SDK and its README if apps should call it |
| Permission or role                         | The area page's routes table; the operation's security scope and Required permissions block                                   |
| Event type                                 | The area page's side effects; the spec's webhook definition                                                                   |
| Socket message, room or refusal            | The realtime page; the `-sdk` package's types                                                                                 |
| Error code                                 | `docs/errors.md` (the convention test fails otherwise); the operation's responses                                             |
| Env variable                               | `docs/configuration.md`, `.env.example`, the chart's `values.yaml` if a deploy sets it                                        |
| Prisma model, partitioning or retention    | The area page's data section; `configuration.md` for a retention period                                                       |
| Job                                        | The area page's jobs table, with why it is safe on many workers                                                               |
| Entry points, `ROLE`, layout               | Root `CLAUDE.md` layout table                                                                                                 |
| Local stack (`docker-compose.yml`, ports)  | Root `README.md` _Getting started_, `CLAUDE.md` _Local development_, the `dev` skill                                          |
| Deployment (image, chart, required config) | Root `README.md` _Deploy_, `charts/zeteo/README.md`                                                                           |
| What works or doesn't                      | Root `README.md` _Current state_                                                                                              |

## Where Things Go

| Doc                    | For                                                                   |
| ---------------------- | --------------------------------------------------------------------- |
| `README.md` (root)     | People: what it is, packages, getting started, deploy, current state  |
| `CLAUDE.md` (root)     | Agents: layout, key conventions, local commands, what not to do       |
| `packages/zeteo/docs/` | How each area behaves; configuration; errors                          |
| `openapi/`             | The API contract, operation by operation                              |
| `zeteo-sdk/README.md`  | How apps use the SDK; its ` ```ts ` examples are type-checked and run |
| `charts/zeteo/README`  | What a deploy needs of Postgres and Redis, and the chart's values     |
| `src/tests/README.md`  | Test layout, projects, tags and test clients                          |
| `.claude/skills/`      | Task guides; shared ones change in the standards repository first     |

There is no `packages/zeteo/README.md` or `CLAUDE.md`: the root files cover the service.

## Writing Rules

- Describe the code as it is. When a page no longer matches the code, fix the page to match the
  code; don't copy a stale pattern.
- Only touch the pages a change affects.
- A rule stated once: a page links to the page that owns a topic instead of repeating it (the
  projects page points at `realtime.md` for socket delivery).
- No history ("we used to…", "since v0.4"), no planning notes, no session notes; the changelog and
  git history keep those.
- Name files, variables, codes and routes in backticks, exactly as the code has them.
- Product names are capitalized in prose (Tereo), lowercase as identifiers (`tereo`); the company
  is VIVO.
- Markdown is formatted with Prettier like the rest of the repo.
