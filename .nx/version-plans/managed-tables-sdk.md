---
"@zeteo-io/sdk": minor
---

Managed tables: `client.rows.insert` (one row or a batch, keyed), `get`, `update` and `delete` with `version`/`ETag` and `If-Match`, and on `client.sources` `createManagedTable`, `changeManagedTable`, `addColumn`, `changeColumn` and `dropColumn`; `canWrite` on grants. Row keys are encoded, and the keys `.` and `..` are refused as HTTP clients normalise dot segments.
