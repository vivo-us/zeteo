---
zeteo: major
---

API fixes for the VIVO coding standards. Breaking:

- **Every collection is a paged list** (`{ data, hasMore, limit, nextCursor, prevCursor }`, with `limit`, `cursor`, `sort`, `sortDir`, `filter[...]` and `includeTotal`; see `docs/lists.md`): `GET /v1/sources/:id/measures` and `/metrics` (by `name`), `/measure-editors`, the `shares` of saved queries, dashboards and saved panels, `GET /v1/saved-queries/:id/dashboards` and `GET /v1/identity-keys/:keyId/missing` (whose `users` is now `data`). The shares' and editors' `ETag` is the whole list's, whichever page was read, so a `PUT` sends it back as before; the `PUT`s still answer the whole list.
- **`canEdit` and `canManageEditors` left the measures and metrics lists** for the new `GET /v1/sources/:id/measure-access`.
- **The admin UI's settings moved from `/ui-config.json` to `GET /v1/ui-config`** (public, the same body).

Also:

- Every `POST` takes an `Idempotency-Key`, the reads among them too (queries, runs, previews, lookups, `test`): an export or a dashboard's run keeps up to 1 MB of the stream it sent, replayed to a repeat; an upload is compared by its body.
- A Google Sheets sync is audited: `zeteo.source.table_synced` for each table it reloads or marks missing.
- A range filter (`filter[x_gte]`) is held to 20 clauses per field, like the rest.
- Redis commands time out on the client after `REDIS_COMMAND_TIMEOUT_MS` (default 5000), and a calendar change reaches every pod at once.
