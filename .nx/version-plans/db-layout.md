---
zeteo: minor
---

One Postgres schema per data area, and Prisma kept behind `utils/db/`. **Upgrade note:** the migration `postgres_schema_per_area` moves every table and enum type out of the `zeteo` schema into `sources`, `grants`, `principal_limits`, `runs`, `saved_queries`, `dashboards`, `uploads`, `connections` and `calendar` (`core` is unchanged), then drops the empty `zeteo` schema. It only runs `ALTER ... SET SCHEMA`, so rows, indexes and foreign keys are kept, and it runs with the usual `prisma migrate deploy`. Anything of yours that reads Zeteo's tables directly, or grants on the `zeteo` schema, must name the new schemas; the uploads reader role must still have no `USAGE` on any of them (the start-up check now refuses it on any of these schemas). Internally, transactions now open in controllers through `withTransaction` (formerly `withAudit`), with audit entries recorded by `audit(tx, ...)`, and nothing outside `src/utils/db/` calls Prisma (a conventions test holds it).
