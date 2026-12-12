# Zeteo Helm chart

Deploys [Zeteo](https://github.com/vivo-us/zeteo) to Kubernetes: separate `api` and `worker`
Deployments from one image, a migration hook Job from the `zeteo-migrate` image, a Service, an
optional Ingress, and a PodDisruptionBudget for each Deployment. The chart is released at the
image's version.

What it does not run: **Postgres, Redis and Tereo**. Zeteo is an app of a [Tereo](https://github.com/vivo-us/tereo)
you already run, and it needs its own Postgres and Redis.

## What Zeteo expects

**Postgres** (its own database; one schema per data area, `core` among them, plus `zu_*` schemas for uploads):
version 15 or later, highly available (a primary with a standby that takes over), and backed up
with point-in-time recovery. Zeteo holds sealed source credentials, grants, saved queries and the
audit outbox there; losing it loses them. The migration Job's role needs to create schemas and
tables. With uploads (`UPLOADS_READER_URL`) the database also needs the read-only role in
[`docker/postgres/uploads-reader.sql`](../../docker/postgres/uploads-reader.sql), and with managed
tables (`MANAGED_WRITER_URL`, which needs uploads) the writer role in
[`docker/postgres/managed-writer.sql`](../../docker/postgres/managed-writer.sql). Managed tables
hold data that exists nowhere else, so point-in-time recovery is required, not advised.

**Redis**: version 7 or later, with persistence (AOF) and failover (Sentinel or a managed
service). It holds rate limits, run leases, refresh locks and the dashboard cache. Losing it
costs no data, but until it is back requests fail with `503`.

**Tereo**: Zeteo's service account and the login clients for the UI and MCP exist in Tereo
(`packages/zeteo/tereo-provisioning.json` declares what Zeteo needs).

## The Secret

The chart does not create secrets. Create one in the release's namespace (or have an operator such
as External Secrets create it) and name it in `secrets.existingSecret`:

```sh
kubectl create secret generic zeteo-secrets \
  --from-literal=DATABASE_URL='postgresql://zeteo:...@postgres.example.com:5432/zeteo' \
  --from-literal=REDIS_URL='redis://redis.example.com:6379' \
  --from-literal=ZETEO_MASTER_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")" \
  --from-literal=CURSOR_KEYS="k1:$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")" \
  --from-literal=CURSOR_KEY_ID='k1' \
  --from-literal=TEREO_CLIENT_SECRET='tereo_sk_...' \
  --from-literal=REQUEST_HANDLER_KEY='...'
```

| Key                             | Holds                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | Zeteo's Postgres (the migration Job reads it too)                                                                                     |
| `REDIS_URL`                     | Redis                                                                                                                                 |
| `ZETEO_MASTER_KEY`              | 32 random bytes, base64url. Wraps the keys that seal every source's settings. **Keep it**: lost, sources cannot be read again         |
| `CURSOR_KEYS`                   | The keys that sign list cursors, as `id:base64key` pairs of 32 bytes separated by commas; every key that may still verify a cursor    |
| `CURSOR_KEY_ID`                 | The id in `CURSOR_KEYS` of the key that signs new cursors. Rotate by adding a key, pointing this at it and dropping the old one later |
| `TEREO_CLIENT_SECRET`           | The secret of Zeteo's service account in Tereo                                                                                        |
| `REQUEST_HANDLER_KEY`           | The key Zeteo's request handler shares with Tereo                                                                                     |
| `UPLOADS_READER_URL` (optional) | Turns uploads on: the read-only role's URL                                                                                            |
| `MANAGED_WRITER_URL` (optional) | With uploads, turns managed tables on: the writer role's URL (`MANAGED_WRITER_POOL_SIZE` and `MANAGED_MAX_INSERT_ROWS` go in `env`)   |

## Install

```sh
helm install zeteo oci://ghcr.io/vivo-us/charts/zeteo --version <version> \
  --set publicUrl=https://zeteo.example.com \
  --set trustProxy=1 \
  --set tereo.url=http://tereo.tereo.svc:4001 \
  --set tereo.clientId=zeteo \
  --set secrets.existingSecret=zeteo-secrets
```

`publicUrl` (https), `trustProxy`, `tereo.url`, `tereo.clientId` and `secrets.existingSecret` are
required; the chart refuses to render without them, or with a setting Zeteo would refuse at start.
`ci/full-values.yaml` shows the admin UI, MCP, source allowlist, ingress and telemetry set.

Before each install and upgrade a hook Job runs the migrations from
`ghcr.io/vivo-us/zeteo-migrate` (same tag as the app image); the pods roll after it succeeds.

## Roles

One image, two Deployments:

- `api` (`ROLE=api`, 2 replicas by default): HTTP only, behind the Service.
- `worker` (`ROLE=worker`, 2 replicas by default): the scheduled catalogue refresh, Google Sheets
  sync and runs housekeeping. It serves no API; its probes use `/health/live` and `/health/ready`
  on port 4202. Several workers are safe: each job takes a Redis lock.

Both have resource requests and limits (`api.resources`, `worker.resources`, which falls back to
the api's), preferred anti-affinity across nodes, and liveness (`/health/live`), readiness
(`/health/ready`) and startup probes. Readiness drops while a pod drains and never for a Postgres
or Redis outage, which would take every pod out at once. A PodDisruptionBudget keeps one pod of
each available. On `SIGTERM` a pod fails readiness, drains for `shutdownTimeoutSeconds` (25) and
closes its connections; `terminationGracePeriodSeconds` (60) is longer.

## Telemetry

Set `otelExporterEndpoint` (an OTLP/HTTP endpoint) to export traces; other `OTEL_*` variables go
in `env`. Without an endpoint nothing is started. Log lines carry `trace_id` and `span_id` for
traced requests. See [`packages/zeteo/docs/deployment.md`](../../packages/zeteo/docs/deployment.md).

## Other values

See `values.yaml`, which is commented: image and migration image, `env` and `extraEnvFrom` for any
other variable in [`.env.example`](../../packages/zeteo/.env.example), `ingress`, `service`,
`serviceAccount`, `podAnnotations`, `nodeSelector`, `tolerations` and `affinity`.
