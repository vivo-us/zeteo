# Errors

Every error body is JSON, whatever the route:

```json
{ "error": "not_found", "error_description": "…", "request_id": "…" }
```

`error` is the stable code, `error_description` is for people, `request_id` repeats the
`X-Request-ID` header, and some errors add fields (named below). Responses carry
`Cache-Control: no-store`. The classes are in `src/utils/errors.ts`, `src/adapters/sql/errors.ts`
and the modules named below. Database error text never reaches a caller.

A `429` or a `503` that can be retried sets `Retry-After` (seconds); a `429` also puts it in the
body as `retryAfter`.

## Any route

| Status | Code                              | Meaning                                                                                                                                                                                                                       |
| ------ | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid_request`                 | The body, query string or path failed validation, or the body is malformed. `issues` lists `path` and `message`                                                                                                               |
| 400    | `invalid_cursor`                  | A list's `cursor` is malformed, changed, signed by an unknown key, or came from another list, sort or filter ([lists.md](lists.md))                                                                                           |
| 401    | `unauthorized`                    | No token, or Tereo refused it                                                                                                                                                                                                 |
| 403    | `forbidden`                       | The caller lacks the permission the route needs                                                                                                                                                                               |
| 404    | `not_found`                       | The thing does not exist, or the caller may not know of it                                                                                                                                                                    |
| 409    | `conflict`                        | A unique or foreign-key violation no route mapped to a narrower code                                                                                                                                                          |
| 409    | `version_conflict`                | A concurrent update (deadlock, serialization failure); re-read and retry                                                                                                                                                      |
| 400    | `invalid_idempotency_key`         | The `Idempotency-Key` is not 1 to 255 visible ASCII characters, or the route's body cannot be compared ([concurrency.md](concurrency.md))                                                                                     |
| 409    | `idempotency_key_reused`          | The key was used with another method, URL or body                                                                                                                                                                             |
| 409    | `idempotency_key_in_progress`     | A request with the key is still running; retry shortly                                                                                                                                                                        |
| 409    | `idempotency_response_not_stored` | The request succeeded earlier but its response was over 1 MB, so it cannot be replayed; look the result up                                                                                                                    |
| 409    | `update_in_progress`              | Another conditional update of the same resource ran for over 5 seconds; retry                                                                                                                                                 |
| 412    | `precondition_failed`             | The `If-Match` names a version the resource no longer has; read it again and apply the change to that                                                                                                                         |
| 413    | `payload_too_large`               | The request body is over the limit                                                                                                                                                                                            |
| 414    | `uri_too_long`                    | The request path is over 4 KiB or its query string over 8 KiB                                                                                                                                                                 |
| 429    | `too_many_requests`               | The caller is over `RATE_LIMIT_PER_SECOND` (or its client address over `RATE_LIMIT_PRE_AUTH_PER_SECOND`), or over a route's own limit such as the people and groups search ([configuration.md](configuration.md#rate-limits)) |
| 500    | `server_error`                    | Unexpected; the cause is in the log under `request_id`                                                                                                                                                                        |
| 502    | `tereo_unreachable`               | Tereo could not be reached                                                                                                                                                                                                    |
| 503    | `temporarily_unavailable`         | The database or a pool was busy, or a lock wait or transaction ran out; retry                                                                                                                                                 |

## Sources and the catalogue

| Status | Code                    | Meaning                                                                                           |
| ------ | ----------------------- | ------------------------------------------------------------------------------------------------- |
| 409    | `slug_taken`            | A source with this slug exists                                                                    |
| 409    | `source_archived`       | The source is archived                                                                            |
| 409    | `not_a_database_source` | The route is for Postgres and Azure SQL sources; an upload source is changed through its uploads  |
| 409    | `not_an_upload_source`  | The route is for upload sources only                                                              |
| 409    | `relation_name_taken`   | A relation of this name exists on the table                                                       |
| 409    | `relation_discovered`   | A relation read from a foreign key cannot be removed; only declared ones can                      |
| 422    | `host_not_allowed`      | The host is outside `SOURCE_ALLOWED_HOSTS` or is never allowed (link-local, metadata)             |
| 422    | `writable_login`        | The login can write or reach beyond its database; use a read-only one or set `allowWritableLogin` |
| 422    | `invalid_relation`      | A declared relation does not fit its tables and columns                                           |
| 502    | `source_unreachable`    | The source could not be reached or refused the login                                              |

## Grants, row rules and identity keys

| Status | Code                            | Meaning                                                                 |
| ------ | ------------------------------- | ----------------------------------------------------------------------- |
| 400    | `invalid_row_rule`              | A row rule does not fit its table; `path` says where                    |
| 409    | `grant_exists`                  | The principal already has a grant on the table; replace it              |
| 409    | `owner_grant_locked`            | An upload source owner's grant cannot be removed or narrowed            |
| 409    | `identity_key_in_use`           | A grant still uses the key; `grantIds` lists them                       |
| 409    | `identity_value_taken`          | Another user already holds this value of the key                        |
| 422    | `invalid_grant`                 | The grant names a column, table or principal that does not fit          |
| 422    | `group_not_allowed`             | Groups can be granted to only in the caller's signed-in organization    |
| 422    | `write_grant_needs_all_columns` | A grant with `canWrite` must be `allColumns`                            |
| 422    | `table_not_writable`            | `canWrite` on a table that is not managed (a row write on one is `409`) |

## Querying and exports

| Status  | Code                         | Meaning                                                                                                                                                                                                                         |
| ------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 403     | `export_not_enabled`         | Exports are off for the source                                                                                                                                                                                                  |
| 403     | `saved_query_not_accessible` | The caller cannot run the saved query, whatever the cause; ask an admin                                                                                                                                                         |
| 409/503 | `row_rule_unavailable`       | The caller's row rule cannot be applied: 409 when a column it reads is gone, it resolves to too many values or the source's Postgres is older than 12; 503 when Tereo's reporting lines could not be read. Never run unfiltered |
| 422     | planner codes below          | A well-formed query that cannot be planned; the body adds `path` and `suggestions`                                                                                                                                              |
| 429     | `too_many_queries`           | The user's concurrent query limit                                                                                                                                                                                               |
| 429     | `too_many_exports`           | The user's concurrent export limit                                                                                                                                                                                              |
| 429     | `source_busy`                | The source's own concurrency limit is reached; retry shortly                                                                                                                                                                    |
| 502     | `query_failed`               | The source could not run the query                                                                                                                                                                                              |
| 503     | `temporarily_unavailable`    | The source's pool had no free connection, or the limit leases could not be reached                                                                                                                                              |
| 504     | `query_timeout`              | The query ran past its time limit                                                                                                                                                                                               |

Planner codes (422), from `src/adapters/sql/errors.ts`: `not_found_or_not_accessible` (a missing
and an ungranted name look the same; `suggestions` offers granted names), `missing_in_source` (the
table or column is gone from the source), `column_not_queryable`, `invalid_operator`,
`invalid_value`, `invalid_grouping`, `invalid_order`, `invalid_having`, `duplicate_output_name`,
`join_parent_missing`, `too_many_joins`, `too_many_parameters`, `too_complex`, and for measures
and metrics `measure_needs_single_rows`, `measure_reads_to_many`, `measure_cycle`,
`measure_too_deep`, `measure_not_aggregate`, `measure_has_no_date`.

## Saved queries, dashboards and saved panels

| Status | Code               | Meaning                                                                     |
| ------ | ------------------ | --------------------------------------------------------------------------- |
| 400    | `invalid_panel`    | A panel or chart setting is wrong; `problems` lists `setting` and `problem` |
| 400    | `invalid_share`    | Sharing with the owner                                                      |
| 400    | `invalid_transfer` | Handing the thing to its current owner                                      |
| 400    | `too_many_tabs`    | The dashboard has 20 tabs already                                           |
| 409    | `tab_name_taken`   | The dashboard has another tab of this name, whatever the case               |
| 409    | `last_tab`         | Removing a dashboard's only tab; delete the dashboard instead               |

## Measures and metrics

| Status | Code                 | Meaning                                                            |
| ------ | -------------------- | ------------------------------------------------------------------ |
| 400    | planner codes        | A draft that does not plan, with the planner's `code` and a `path` |
| 409    | `measure_name_taken` | A measure or metric of this name exists on the source              |
| 409    | `measure_in_use`     | Other measures or metrics use it and would break; they are listed  |

## Uploads and Google Sheets

| Status | Code                                                                                                                                | Meaning                                                                                                                                                                       |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 404    | `uploads_not_configured`                                                                                                            | Uploads are off (`UPLOADS_READER_URL` is unset)                                                                                                                               |
| 404    | `managed_tables_not_configured`                                                                                                     | Managed tables are off (`MANAGED_WRITER_URL` or `UPLOADS_READER_URL` is unset)                                                                                                |
| 404    | `staging_not_found`                                                                                                                 | The upload does not exist, has expired, or is another user's                                                                                                                  |
| 404    | `google_not_configured`                                                                                                             | No Google service-account key has been saved                                                                                                                                  |
| 409    | `name_taken`                                                                                                                        | The source or its table already has this name                                                                                                                                 |
| 409    | `quota_exceeded`                                                                                                                    | The owner would store more than `UPLOAD_QUOTA_BYTES`                                                                                                                          |
| 409    | `not_a_file_upload`                                                                                                                 | The route is for a file's table, not a Sheets or merged one                                                                                                                   |
| 409    | `table_in_merged_table`                                                                                                             | A merged table uses this table; edit it first                                                                                                                                 |
| 409    | `sheet_in_use`                                                                                                                      | The spreadsheet is already another owner's source                                                                                                                             |
| 409    | `tab_already_added`                                                                                                                 | The tab is already a table of the source                                                                                                                                      |
| 409    | `nothing_to_sync`                                                                                                                   | The source has no Sheets tables                                                                                                                                               |
| 413    | `file_too_large`                                                                                                                    | The file is over `UPLOAD_MAX_BYTES`                                                                                                                                           |
| 415    | `unsupported_file_type`                                                                                                             | Only CSV and xlsx files are read                                                                                                                                              |
| 422    | `empty_file`                                                                                                                        | The file has no data                                                                                                                                                          |
| 422    | `unsupported_encoding`, `invalid_character`, `malformed_csv`, `malformed_xlsx`, `row_too_long`, `too_many_rows`, `too_many_columns` | The file cannot be read or is over `UPLOAD_MAX_ROWS` or `UPLOAD_MAX_COLUMNS`; `row` says where when it is a row                                                               |
| 422    | `cast_failed`                                                                                                                       | A column has values not of the type asked for                                                                                                                                 |
| 409    | `not_a_managed_table`                                                                                                               | The change is for a managed table's definition (its name, primary key)                                                                                                        |
| 409    | `not_a_file_table`                                                                                                                  | The route is for a file's table; a managed table's columns change through its definition                                                                                      |
| 409    | `column_needs_default`                                                                                                              | A non-null column cannot be added to a table with rows without a default                                                                                                      |
| 409    | `constraint_invalid`                                                                                                                | Existing rows break a not-null, unique, enum or foreign-key constraint the change adds: `column`, `constraint`, `count` and, when the caller may read them, up to 10 `values` |
| 409    | `enum_value_in_use`                                                                                                                 | Rows hold an enum value the change removes: `column`, `value`, `count`                                                                                                        |
| 409    | `primary_key_invalid`                                                                                                               | The column chosen as the key is not unique and non-null, or not a text, number or uuid column                                                                                 |
| 409    | `primary_key_referenced`                                                                                                            | A relation points at the primary key being replaced                                                                                                                           |
| 409    | `table_referenced`                                                                                                                  | A foreign key of another table points at this table                                                                                                                           |
| 409    | `column_referenced`                                                                                                                 | A relation uses the column being dropped                                                                                                                                      |
| 422    | `foreign_key_target_invalid`                                                                                                        | A foreign key must point at the target table's primary key or a unique column                                                                                                 |
| 422    | `primary_key_immutable`                                                                                                             | The key column cannot be dropped, retyped or made nullable                                                                                                                    |
| 422    | `read_only_column`                                                                                                                  | A system column cannot be changed                                                                                                                                             |
| 422    | `invalid_column`                                                                                                                    | The column as the change leaves it does not fit its own rules (an enum on a number column, a default outside the enum)                                                        |
| 422    | `invalid_sheet_link`                                                                                                                | Not a Google Sheets link                                                                                                                                                      |
| 422    | `sheet_not_accessible`                                                                                                              | The service account cannot read the spreadsheet; share it as a Viewer                                                                                                         |
| 422    | `google_key_rejected`                                                                                                               | Google did not accept the service-account key                                                                                                                                 |
| 422    | `not_synced`                                                                                                                        | Only an upload source has a sync interval                                                                                                                                     |
| 429    | `sync_too_soon`                                                                                                                     | The source was synced less than a minute ago                                                                                                                                  |
| 429    | `too_many_stagings`                                                                                                                 | The user holds `UPLOAD_MAX_STAGINGS` unconfirmed uploads                                                                                                                      |
| 429    | `too_many_uploads`                                                                                                                  | The user has `UPLOAD_MAX_IN_FLIGHT` uploads in flight                                                                                                                         |
| 502    | `google_unavailable`                                                                                                                | Google could not be reached                                                                                                                                                   |
| 502    | `google_sign_in_failed`                                                                                                             | Google refused the stored key; an admin should check it                                                                                                                       |
| 503    | `upload_source_busy`                                                                                                                | The upload source is being changed; retry shortly                                                                                                                             |
| 503    | `uploads_misconfigured`                                                                                                             | The reader role or its settings are wrong; ask the operator                                                                                                                   |

## Managed table rows

The rows API (`/v1/sources/{sourceId}/tables/{tableId}/rows`). An error about one row of a batch
insert adds its 0-based `index`; errors about a column add `column`.

| Status  | Code                          | Meaning                                                                                                    |
| ------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 400     | `invalid_key`                 | The row key in the URL is not a value of the key column's type                                             |
| 403     | `row_rule_violation`          | The row inserted, or left by an update, would be outside the rows the caller may write                     |
| 404     | `not_found_or_not_accessible` | The table or row is missing, ungranted, outside the caller's row rule, or of an archived source: all alike |
| 409     | `table_not_writable`          | The table is not a managed table                                                                           |
| 409     | `unique_violation`            | Another row has this value of a unique column or the key; names the column, never the row                  |
| 409     | `row_referenced`              | Other rows still refer to the row, so it cannot be deleted, nor a unique value they refer to changed       |
| 409/503 | `row_rule_unavailable`        | The caller's row rule cannot be applied (as for queries); nothing is written                               |
| 412     | `precondition_failed`         | The `If-Match` names another version of the row                                                            |
| 422     | `invalid_value`               | A value does not fit its column's type; `reason` says how                                                  |
| 422     | `unknown_column`              | The table has no such column (or it was dropped), or the caller's grants do not reach it                   |
| 422     | `read_only_column`            | A system column (`id`, `version`, `created_at`, `updated_at`) or a generated key cannot be written         |
| 422     | `primary_key_immutable`       | A row's key cannot be changed; delete the row and insert it again                                          |
| 422     | `required_column`             | A non-null column without a default is left out of an insert, or set to `null`                             |
| 422     | `enum_violation`              | The value is not one of the enum column's values                                                           |
| 422     | `reference_not_found`         | A foreign key value names no row the caller can read: a hidden parent and a missing one answer the same    |
| 503     | `temporarily_unavailable`     | No writer connection was free in time; retry after `Retry-After`                                           |
| 503     | `upload_source_busy`          | A lock wait passed 5 seconds or the write ran past its 30-second limit; nothing was written                |

## MCP

A tool error carries the same `error` code and description as the HTTP body; a 5xx is logged at
error level.
