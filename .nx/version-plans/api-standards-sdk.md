---
"@zeteo-io/sdk": major
---

The lists the API now pages return `Page`s and take list options, so `paginate` follows them: `measures.list`, `metrics.list`, `measures.editors` (with the whole list's `version`), `listShares` of saved queries, dashboards and saved panels (likewise), `savedQueries.dashboards` and `identityKeys.missing` (`Page<MissingIdentityValue>`; `MissingIdentityValues` is gone). `ListMeasuresResponse` and `ListMetricsResponse` are gone, and `canEdit` and `canManageEditors` come from the new `measures.access(sourceId)` (`MeasureAccess`). New: `ui.config()` (`GET /v1/ui-config`). Every `POST` now carries an `Idempotency-Key`, reads included; `sources.test` is now repeated after a 5xx, and exports, `dashboards.run` and `uploads.create` are still never repeated.
