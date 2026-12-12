# Zeteo

**ζητέω** (_zēteō_) — _to seek._

Zeteo (Greek _zēteō_, "to seek") is a query service for apps built on
[Tereo](https://github.com/vivo-us/tereo): admins register databases as sources and grant tables
and columns to Tereo users and groups; people query through a validated JSON query language over
HTTP or through an AI connected over MCP. It is written in TypeScript and released under
Apache-2.0.

Zeteo uses Tereo only through its released artifacts: `@tereo-io/sdk` and `@tereo-io/mcp` from
npm, and, for the end-to-end run, Tereo's published Docker image.

## Packages

| Path                 | Contents                                                                                                                 | Published                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| `packages/zeteo`     | The service: an Express app on port 4201 with Prisma + Postgres and Redis                                                | As the image `ghcr.io/vivo-us/zeteo` |
| `packages/zeteo-sdk` | `@zeteo-io/sdk`: the TypeScript client for Zeteo's API ([README](packages/zeteo-sdk/README.md))                          | To npm                               |
| `packages/zeteo-ui`  | The admin UI, a Vite + React app; its build ships in Zeteo's image ([README](packages/zeteo-ui/README.md))               | In the image                         |
| `packages/zeteo-e2e` | The end-to-end workspace: Playwright and Vitest against a real Tereo, run in CI ([README](packages/zeteo-e2e/README.md)) | Not published                        |

Outside `packages/`:

| Path              | Contents                                                                                                                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins/zeteo/`  | A Claude Code plugin: the Zeteo MCP server and two skills (querying and dashboards) whose `reference.md` files are generated from the service's query reference ([docs/mcp.md](packages/zeteo/docs/mcp.md#the-claude-code-plugin)) |
| `.claude-plugin/` | The plugin marketplace file that lists `plugins/zeteo/`                                                                                                                                                                            |
| `local-instance/` | Your own local Zeteo with a real Tereo, the admin UI and MCP, started by one script ([local-instance/README.md](local-instance/README.md))                                                                                         |
| `docker/`         | The image's Dockerfile, the migrate script and the test stacks                                                                                                                                                                     |

## Getting started

### Try it

To run your own instance to sign in to and try, with Docker and [nvm](https://github.com/nvm-sh/nvm)
installed, clone this repository and, from its root, run `nvm install` (it uses `.nvmrc`), then:

```sh
local-instance/start.sh       # prints the admin UI's URL and the admin's sign-in
local-instance/start.sh --demo  # the same, with Microsoft's AdventureWorks sample to query
```

On Windows it runs in WSL2. It pulls Tereo's and Zeteo's released images and starts them in Docker, keeps their data between restarts,
and creates the first admin. Adding a database or a file, inviting people and connecting Claude are
in [local-instance/README.md](local-instance/README.md).

### Develop

`npm run dev` and `docker compose up` run Zeteo against the test Tereo (`docker/test/tereo/`), a
released Tereo image provisioned with Zeteo's document and the test clients, for working on its
code: requests sign in with tokens that Tereo issues. `docker compose up` starts that Tereo itself;
for `npm run dev`, `npm run test:tereo:up` in `packages/zeteo` starts it on port 4231, where
`.env.example`'s `TEREO_URL` points, and you set `TEREO_CLIENT_SECRET` (from
`packages/zeteo/src/tests/fixtures/tereo-test.env`) and a `REQUEST_HANDLER_KEY` in `.env`. Neither
serves the admin UI, which needs a Tereo login client and a user to sign in as, as in _Try it_
above.

```sh
npm install
docker compose up -d postgres redis                      # host ports 5462 / 6409
docker compose up -d mssql                               # only for the Azure SQL tests: host port 1463
cp packages/zeteo/.env.example packages/zeteo/.env     # then set ZETEO_MASTER_KEY and CURSOR_KEYS (generators in the file)
cd packages/zeteo
npx prisma generate && npx prisma migrate deploy
npm run test:tereo:up                                    # the test Tereo on http://127.0.0.1:4231
npm run dev                                              # http://localhost:4201/health/ready
```

Run the checks CI runs before pushing:

```sh
npm run format && npm run sort-imports && npm run lint && npm run check
```

The tests: `npm run test:unit` and `npm run test:int` in `packages/zeteo` (the int suite needs the
three containers above), `docker/test/run.sh` for the whole suite in isolated stacks, as CI runs
it, and `npm run test:e2e` for the end-to-end run against a released Tereo image, which CI runs in its `e2e` job
(it ends with a Playwright test of the admin UI in Chromium; `npx playwright install chromium` once).

Conventions for contributors and for Claude Code are in [CONTRIBUTING.md](CONTRIBUTING.md) and
[CLAUDE.md](CLAUDE.md).

## Deploy

Zeteo ships as the image `ghcr.io/vivo-us/zeteo` (the admin UI and the MCP preview card are in it),
which runs as a non-root user and needs Postgres and Redis. Apply the database migrations once per
deploy with the migrate image, `ghcr.io/vivo-us/zeteo-migrate`, published with the same tags
(compose's `migrate` service and the Helm chart's hook Job run it), not on every replica's start. The required configuration is `DATABASE_URL`, `REDIS_URL`, `PUBLIC_URL`,
`ZETEO_MASTER_KEY` and the Tereo connection (`TEREO_URL`, `TEREO_CLIENT_ID`, `TEREO_CLIENT_SECRET`,
`REQUEST_HANDLER_KEY`); everything else, including how to turn on the admin UI, MCP and Uploads, is
in [docs/configuration.md](packages/zeteo/docs/configuration.md). On Kubernetes, deploy with the
Helm chart in `charts/zeteo` ([charts/zeteo/README.md](charts/zeteo/README.md)): separate `api` and
`worker` Deployments and the migration hook Job.

## Documentation

- [Configuration](packages/zeteo/docs/configuration.md): every environment variable.
- [Errors](packages/zeteo/docs/errors.md): every error code the API returns.
- HTTP API reference: `packages/zeteo/openapi/openapi.yaml`.
- Sources and the catalogue: [sources](packages/zeteo/docs/sources.md),
  [catalog](packages/zeteo/docs/catalog.md), [Azure SQL](packages/zeteo/docs/azure-sql.md),
  [uploads and Google Sheets](packages/zeteo/docs/uploads.md),
  [managed tables](packages/zeteo/docs/managed-tables.md).
- Access: [grants](packages/zeteo/docs/grants.md), [row rules](packages/zeteo/docs/row-rules.md).
- Querying: [querying](packages/zeteo/docs/querying.md), [export](packages/zeteo/docs/export.md),
  [saved queries](packages/zeteo/docs/saved-queries.md),
  [dashboards](packages/zeteo/docs/dashboards.md), [measures](packages/zeteo/docs/measures.md),
  [calendar](packages/zeteo/docs/calendar.md), [MCP and the Claude Code plugin](packages/zeteo/docs/mcp.md).
- [Admin UI](packages/zeteo/docs/admin-ui.md): turning it on, each screen, local development, and
  its server side (`/v1/me`, the people and groups search, the login client it needs).
- [Code style](docs/code-style.md), [CONTRIBUTING.md](CONTRIBUTING.md), [CLAUDE.md](CLAUDE.md) and
  [SECURITY.md](SECURITY.md).

The design spec and its plans are under `docs/superpowers/` (kept out of version control).

## Current state

Works today: the service starts and connects to Postgres and Redis, `GET /health/live` answers `200` while the
process is up, and `GET /health/ready` answers `200` until the process starts to shut down, then
`503` with `{"status":"draining"}` (neither checks Postgres or Redis; requests that need them answer
`503`). Requests sign in with a Tereo token
(`authenticate`, `requirePermission`; the integration tests run against a real Tereo),
and changes write audit entries to Tereo's outbox.

- **Sources.** Administrators register, list, change, archive and test Postgres and Azure SQL
  sources under `/v1/sources` (settings encrypted at rest, hosts limited by
  `SOURCE_ALLOWED_HOSTS`, a login check that refuses writable logins unless overridden).
- **Catalogue.** Each source's tables, views, columns and foreign keys are read when it is created,
  when its settings or schemas change, on `POST /v1/sources/:sourceId/refresh` and by a daily job;
  a refresh marks what disappeared instead of deleting it and never changes ids or descriptions.
  Administrators describe tables and columns, read the discovered relations and declare their own,
  under `/v1/sources/:sourceId/tables` and `/relations`.
- **Grants.** `/v1/grants` gives a user or group one table, all its columns or a list. Default deny.
  A grant may also limit which rows it reaches, with a row rule that can compare a column against
  the caller's own identity values (`/v1/identity-keys`), so a rep sees their own orders, or, with
  `below`, those of the caller and everyone who reports to them in Tereo's reporting lines, so a
  director sees their whole team's; any "All
  rows" grant overrides other grants' limits, otherwise a caller's rules are OR'd, and results say
  `rowsLimited` ([docs/row-rules.md](packages/zeteo/docs/row-rules.md)).
  `/v1/principal-limits` gives a user or group its own limits on how many queries and exports it
  runs at once, in place of the environment's defaults; each source has its own limits too.
- **Querying.** `GET /v1/catalog` lists what the caller may query, with the query language's JSON
  Schema; `POST /v1/query` runs a validated query, read-only and within limits, with the same
  language and results on both engines; `GET /v1/runs` reads the record of every query.
- **Export.** `POST /v1/export?format=ndjson|csv` streams the result of the same query, up to the
  source's export cap, from sources whose exports are on; gzipped when the client accepts it. An
  NDJSON stream's last line, or a CSV stream's trailers, say whether it ended complete or capped.
- **Saved queries.** A user keeps a query under a name at `/v1/saved-queries`, runs and exports it,
  shares it with users and groups, copies it and hands it to another owner. A recipient runs it
  with their own grants only; one who lacks them is told to ask an admin and sees neither the query
  nor its source. `GET /v1/me/runs` lists a caller's own runs.
  ([docs/saved-queries.md](packages/zeteo/docs/saved-queries.md))
- **Dashboards.** A dashboard is one or more tabs, each a grid of panels, each panel a saved query
  shown as a chart, a stat or a table (whose rows and cells conditional formatting rules can
  colour), and section headers (a title and an optional subtitle across the grid) between groups of them, with saved panels to reuse a chart on many dashboards. Dashboards and saved panels are
  shared and copied as saved queries are; a saved query's owner makes it "Available for
  dashboards" for others' panels. Every viewer runs every panel with their own grants, over a
  time range built from relative dates, as a stream of one line per panel
  (`POST /v1/dashboards/{id}/run`). Dashboard results are cached briefly in Redis
  (`DASHBOARD_CACHE_TTL_SECONDS`) and a dashboard's runs are recorded once per viewer per query
  per `DASHBOARD_RECORD_WINDOW_MINUTES`. The UI has Dashboards (one tab shown and run at a time, named
  in the address; in Edit layout, tabs added, renamed, moved and deleted, panels moved between
  tabs, and several panels selected with Ctrl-click or Cmd-click and resized together), a display
  mode for wall screens and admin pages. ([docs/dashboards.md](packages/zeteo/docs/dashboards.md))
- **Measures and the calendar.** A measure is a named, described aggregate on one table, such as
  `paid_revenue`, defined once per source by an editor (`zeteo.measures.write` and the source's
  editor list) and used by name in any query (`{ "measure": "paid_revenue" }`), saved query,
  dashboard panel or MCP conversation; it shows only to callers granted everything it reads. The
  query language gains `case`, date arithmetic (`dateAdd`, `dateDiff`, `datePart`), business-day
  functions over columns at any grain (counts between dates, per period, elapsed and remaining,
  `addBusinessDays`, the `isBusinessDay` filter), and fiscal buckets and relative units. One
  calendar for the install (`/v1/calendar`, `zeteo.calendar.write`) keeps working days, holidays,
  the fiscal year start and the time zone that relative dates, buckets and business days follow. A measure can be **fixed** (one value that ignores the query's filters, usable from any
  table and as a comparison value in filters) and can name a date column; a **metric** is a named
  formula over measures of different tables (`roas`), asked for by name in a metric query
  (`{ "metrics": [...], "bucket"?, "range"? }`) that lines each measure up per period by its own
  date column, also from dashboards (time column `"range"`), saved queries and MCP. Dashboards gain
  a gauge chart; a metric's formula can divide by each period's business days
  (`businessDaysInPeriod`). Not there: filters on non-date dimensions in metric queries, metrics
  using metrics, and business hours.
  ([docs/measures.md](packages/zeteo/docs/measures.md), [docs/calendar.md](packages/zeteo/docs/calendar.md))
- **Managed tables.** With `MANAGED_WRITER_URL` set (and uploads), a table of an upload source can be
  defined with typed columns, a primary key, enums, unique columns and foreign keys to other managed
  tables, and its rows written over REST (`/v1/sources/:id/tables/:tableId/rows`: insert one or up to
  1,000, read, update and delete, with `ETag`/`If-Match` and idempotency keys) by callers holding
  `zeteo.data.write` and a write grant (`canWrite`), whose row rule bounds the rows they may write.
  A row is read with `GET .../rows/:key` and many through the query language. Counts toward the upload quota; row writes are not
  audited, schema changes are ([docs/managed-tables.md](packages/zeteo/docs/managed-tables.md)). Not
  there: bulk update and delete, composite keys, writes from the UI or MCP.
- **Run log.** Every query and export is recorded, with an audit entry in Tereo; a job closes
  exports whose process died and drops the run log's monthly partitions older than
  `QUERY_RUNS_RETENTION_DAYS` (90).
- **MCP.** With `MCP_ALLOWED_CLIENTS` set, `/mcp` serves these tools to an AI signed in through
  Tereo: `list_sources`, `list_tables` and `describe_table` to discover what it may
  query, and `query`, which runs the same engine as `POST /v1/query` (100 rows by default, at most
  5,000 or 1 MB), `query_guide` (the full query and dashboard reference), and tools for saved
  queries, dashboards and saved panels, with short instructions that say what Zeteo is for and list the
  caller's own sources, and, in clients that support MCP Apps, preview cards for panels and dashboards.
  A Claude Code plugin in `plugins/zeteo/` adds the MCP server and querying and dashboard skills
  ([docs/mcp.md](packages/zeteo/docs/mcp.md#the-claude-code-plugin)). A user sees them only with
  `zeteo.mcp.read` (the role `zeteo_mcp_user`), and each needs `zeteo.data.read` too.

Not there yet: row rules that follow relations.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
