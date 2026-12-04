---
zeteo: major
---

`ROLE` (`all` by default, `api` or `worker`) and `WORKER_HEALTH_PORT` split the HTTP server from the scheduled jobs (catalogue refresh, Sheets sync, runs housekeeping); a worker answers `/health/live` and `/health/ready` on its own port. OpenTelemetry traces export over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (loaded with `node --import`), and log lines carry `trace_id` and `span_id`. Migrations moved to their own image, `ghcr.io/vivo-us/zeteo-migrate` (the `migrate` Dockerfile target, published with the same tags), and the app image no longer carries the Prisma CLI or `migrate.sh`: anything that ran `./migrate.sh` from the app image runs the migrate image instead (`ZETEO_MIGRATE_IMAGE` in `local-instance/`). The Helm chart `charts/zeteo` runs separate `api` and `worker` Deployments with a migration hook Job.
