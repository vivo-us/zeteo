# Deployment

Zeteo ships as two images and a Helm chart, all at the same version:

- `ghcr.io/vivo-us/zeteo`: the app. It carries no migration tooling (the Prisma CLI is a dev
  dependency).
- `ghcr.io/vivo-us/zeteo-migrate`: the `migrate` target of `docker/Dockerfile`. It carries the
  Prisma CLI and the migrations and runs `./migrate.sh` once per deploy: `docker-compose.yml`'s
  `migrate` service, and the chart's hook Job.
- Both images are published for `linux/amd64` and `linux/arm64`. The Dockerfile's `build` and `ui`
  stages run on the build host whatever the target, since their output (compiled JS, the admin
  UI's static files and a Prisma client with a wasm query compiler) is the same on both; CI's
  `image-arm64` job builds both images for arm64 under emulation, as the publish workflow does.
- `charts/zeteo`: the chart ([its README](../../../charts/zeteo/README.md)), CI-linted with
  `helm lint --strict` and rendered with each file in `charts/zeteo/ci/`.

## `ROLE`

One image runs three ways, chosen by `ROLE` (`src/index.ts`):

| `ROLE`          | Runs                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------ |
| `all` (default) | HTTP and the scheduled jobs in one process: local development and small deployments                          |
| `api`           | HTTP only                                                                                                    |
| `worker`        | The jobs only (`src/worker.ts`), answering `/health/live` and `/health/ready` on `WORKER_HEALTH_PORT` (4202) |

The jobs are the catalogue refresh and Google Sheets sync (`src/jobs/refreshSources.ts`) and the
runs housekeeping (`src/jobs/runsHousekeeping.ts`). Each takes a Redis lock, so any number of
workers may run. Every role connects to Postgres and Redis and starts the Tereo client, whose outbox
reaper delivers audit entries.

The worker's health port checks nothing outside the process: liveness is "it answers", readiness
drops only while the process drains, so a Postgres or Redis outage does not pull every pod from
service.

## Managed tables

With `MANAGED_WRITER_URL` set ([managed-tables.md](managed-tables.md)), Zeteo's Postgres holds data
that exists nowhere else, written by apps. So:

- **Point-in-time recovery is required**, not advised: a restore to a moment is the only way back
  from a bad write. The catalogue and the data change together, so restore the whole database.
- **Autovacuum** must stay on and keep up. Updates and deletes leave dead rows in the `zu_*` tables;
  watch their dead tuples and tune `autovacuum_vacuum_scale_factor` per busy table if needed.
- **`MANAGED_WRITER_POOL_SIZE`** (default 10) is writer connections per process: total at most
  replicas times it, which counts against the database's `max_connections` beside `DB_POOL_MAX`.
  A write waits up to 5 seconds for a free connection.
- The writer role (`docker/postgres/managed-writer.sql`) is created by the operator, as the reader is.

## Cursor keys

Every role needs `CURSOR_KEYS` and `CURSOR_KEY_ID` outside `NODE_ENV=test` ([configuration.md](configuration.md);
the cursors they sign are in [lists.md](lists.md)). Provide them as secrets, the same in every `api`
pod: a cursor signed by one replica must verify on another. A key the pods do not all know turns a
page request that lands on another pod into `400 invalid_cursor`. The chart reads both from
`secrets.existingSecret` ([its README](../../../charts/zeteo/README.md)). To rotate, add a key to
`CURSOR_KEYS` first, roll out, then point `CURSOR_KEY_ID` at it and roll out again; drop the old key
when cursors it signed are no longer wanted.

## OpenTelemetry

`src/telemetry/register.ts` is loaded before the app with `node --import` (`npm start`, `npm run
dev` and the image's `NODE_OPTIONS` do it). It starts the OpenTelemetry SDK only when an OTLP
endpoint is configured through the standard variables, and does nothing otherwise:

| Variable                                                            | Effect                                                            |
| ------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | Where traces go (OTLP over HTTP); none set, telemetry is off      |
| `OTEL_SERVICE_NAME`                                                 | Service name (default `zeteo`)                                    |
| `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG`                    | Sampling (default: parent-based, every root trace)                |
| `OTEL_SDK_DISABLED=true`                                            | Off even with an endpoint                                         |
| `OTEL_LOG_LEVEL`                                                    | The SDK's own diagnostics (default `warn`, written as JSON lines) |
| `DEPLOY_ENV`                                                        | The `deployment.environment.name` attribute (default `NODE_ENV`)  |
| `OTEL_SERVICE_VERSION`                                              | The `service.version` attribute (default the package's version)   |

These are read before `src/env.ts` loads, so they are not in [configuration.md](configuration.md)'s schema.

Only traces are exported; logs go to stdout. Spans cover HTTP, Express, Redis, Prisma and outbound
`fetch`; health probes start no trace. Pino lines written inside a traced request carry `trace_id`
and `span_id`, beside `request_id`.

Spans never carry credentials or users' queries: URLs lose their query string, outbound `fetch`
spans keep only the origin, Redis spans only the command name, and the `pg` and `tedious`
(SQL Server) driver instrumentations are off, so the SQL Zeteo runs against sources is not
exported. Prisma's spans for Zeteo's own database remain.
