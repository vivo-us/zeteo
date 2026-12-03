---
"@zeteo-io/sdk": minor
---

`health.get()` is replaced by `health.live()` (`GET /health/live`) and `health.ready()` (`GET /health/ready`, which resolves the `draining` 503 status instead of throwing). `HealthStatus` is now `{ status: "ok" | "draining"; timestamp }`: the probes check no dependency, so the `postgres` and `redis` fields are gone. The operations `getHealth` are now `getLiveness` and `getReadiness`.
