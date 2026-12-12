# Managed tables

A managed table is a table of an [upload source](uploads.md) whose rows an app writes through the
API, instead of loading them from a file or a spreadsheet. A person with `zeteo.uploads.write`
defines it (columns, a primary key, enums, unique columns, foreign keys to other managed tables);
people and service accounts with a **write grant** insert, read, change and delete its rows over
REST. Reading many rows stays the query language (`POST /v1/query`, [querying.md](querying.md)),
unchanged: a managed table is queried, granted, shared, measured and merged like any other table of
the source.

Managed tables are **off** until `MANAGED_WRITER_URL` is set, and they need uploads too
(`UPLOADS_READER_URL`). While off, the managed-table routes answer `404
managed_tables_not_configured`. A start with the writer URL but not the reader URL logs a warning
and managed tables stay off.

## Permissions

| Who                                                             | Can                                                                                                                    |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `zeteo.uploads.write` (with `zeteo.data.read`), owner of source | define, change and drop managed tables, columns and foreign keys on their own upload source ([uploads.md](uploads.md)) |
| `zeteo.sources.write`                                           | the same on any upload source                                                                                          |
| `zeteo.data.write` and a **write grant** on the table           | insert, change and delete rows (users and service accounts alike)                                                      |
| `zeteo.data.read` and any grant on the table                    | read a row (`GET .../rows/:key`), and query                                                                            |

`zeteo.data.write` is the coarse gate (may this caller write at all; in `zeteo_admin` and
`zeteo_user`, not in `zeteo_mcp_user`), the grant the fine one (which tables and rows). A table the
caller has no grant on is `404 not_found_or_not_accessible`, as for queries.

## Defining a table

`POST /v1/sources/:sourceId/tables` with `kind: "managed"` creates a table (without `kind`, it adds
tables from a staged file as before):

```json
{
  "kind": "managed",
  "name": "deals",
  "description": "Open deals",
  "primaryKey": "ref",
  "columns": [
    { "name": "ref", "type": "text" },
    {
      "name": "status",
      "type": "text",
      "nullable": false,
      "default": { "value": "open" },
      "enum": ["open", "won", "lost"]
    },
    { "name": "amount", "type": "number", "nullable": true },
    { "name": "closed_on", "type": "date", "nullable": true }
  ]
}
```

A name the source already has is `409 name_taken`; a definition that does not fit is `400
invalid_request`. Creating the table writes `zeteo.managed_table.created`.

### Columns

- `type`: `text`, `number`, `boolean`, `date`, `timestamp` or `uuid`. A `uuid` column is stored as
  `text` with a format `CHECK`; the query language sees `text`.
- `nullable` and `unique` (one column per constraint; a duplicate is `409 unique_violation`).
- `default`: `{ "value": <literal> }`, `{ "now": true }` (date and timestamp) or `{ "uuid": true }`
  (uuid). A column with a default never blocks an insert.
- `enum`: on `text` only, at most 500 values of at most 200 characters, kept in order. A `CHECK`
  holds them, and `GET .../tables/:tableId`, the caller's catalogue and MCP `describe_table` show them
  as `enumValues`.
- Names are lowercase letters, digits and `_`, start with a letter and take at most 63 bytes; the
  system column names and names containing `__load_` are refused.
- `description` (table and column): at most 2,000 characters, as for any table's. No text value
  of a definition (enum values, a default, a description) may contain the NUL character.

### System columns

Every managed table has `id` (a bigint identity, the key when none is chosen), `version` (1 on
insert, plus one on each update; the row's `ETag`), `created_at` and `updated_at`. They are read and
granted like any column and never written (`422 read_only_column`).

### Primary key

One column of type `text`, `number` or `uuid`, given as `primaryKey` (default `id`). A `number` key
is generated, a `uuid` key is generated when it has a `uuid` default, and a `text` key is supplied by
the caller. A row's key never changes (`422 primary_key_immutable`): delete the row and insert it
again. `PATCH .../tables/:tableId` renames or describes the table and may choose another key if the
column is non-null and unique across the rows (`409 primary_key_invalid`, naming up to 10 offending
values when the caller may read them); foreign keys to the old key must be removed first (`409
primary_key_referenced`; a declared relation that is not a foreign key does not block it). The
column leaving the key stays unique (`id` too, whenever another column is the key); a `number` key
that was generated stops being generated and becomes an ordinary unique `number` column, keeping
its values. `PATCH` on a table that is not managed is `409 not_a_managed_table`.

### Schema changes

| Route                                          | Change                                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `POST .../tables/:tableId/columns`             | add a column; non-null without a default on a table with rows is `409 column_needs_default`    |
| `PATCH .../tables/:tableId/columns/:columnId`  | rename, retype, describe, and change `nullable`, `unique`, `default`, `enum`                   |
| `DELETE .../tables/:tableId/columns/:columnId` | drop the column; its catalogue row gets `missingSince`, so grants keep their references        |
| `DELETE .../tables/:tableId`                   | as for any upload table; `409 table_referenced` while another table's foreign key points at it |

Each change is `ALTER TABLE` in one transaction under the source's lock, with a lock timeout of 5
seconds (`503 upload_source_busy`, retry after `Retry-After`), and is audited. A retype that a value
does not cast to is `422 cast_failed` with the count and, when the caller may read them, the keys of
the first rows. A column made non-null, unique or an enum when rows break it is `409
constraint_invalid` (`column`, `constraint`, `count`); removing an enum value rows use is `409
enum_value_in_use`; `enumRenames` renames values and the rows holding them together. A retype or a
rename that would leave two rows of a unique column (or the key) with one value is `409
constraint_invalid` (`constraint: "unique"`), checked before anything changes. Dropping or
retyping a key or a column a foreign key uses is `409 primary_key_referenced` or
`column_referenced`. A merged table over a managed table survives a change (its view is rebuilt
around it). Routes for a file's table (re-upload, retype through staging) answer `409
not_a_file_table` on a managed one.

## Relations

`POST /v1/sources/:sourceId/relations` between two managed tables of the same source creates a real
**foreign key** (`ON DELETE RESTRICT ON UPDATE RESTRICT`, deferrable) with the declared relation, in one
transaction: one column to the target's primary key or a unique column of the same type, every
existing row satisfying it (`409 constraint_invalid` counts the orphans). Deleting the relation drops
the key. Between any other tables a relation stays declared only. Changes write
`zeteo.managed_relation.created` and `.deleted`.

## Write grants

A grant with `canWrite: true` ([grants.md](grants.md)) lets its principal write the table's rows. It
must be `allColumns` (`422 write_grant_needs_all_columns`), on a managed table (`422
table_not_writable`), and carries `rowAccess` and `rowRule` like any grant. The owner's grant on a
managed table is a write grant and cannot lose it. A `PUT` replaces the grant whole, so replacing a
write grant means sending `canWrite: true` again.

**Rows a caller may write.** The rows the formula of [row-rules.md](row-rules.md) gives over their
write grants alone, **and** the rows they can read (their read reach over all their grants): a caller
never writes a row they cannot read. An update or delete reaches only those rows, and the row an
insert or update leaves must still be in them (checked in the same transaction; otherwise `403
row_rule_violation` and nothing is written). `GET /v1/grants/effective` shows `canWrite` and
`writeReach`. A rule that cannot apply is `409 row_rule_unavailable` (a column missing, too many
values), and one whose reporting lines cannot be read is `503 row_rule_unavailable`, as for queries.

## The rows API

`/v1/sources/:sourceId/tables/:tableId/rows`. The table must be managed (`409 table_not_writable`).

| Route                  | Permission         | Result                                                                                                                                                                     |
| ---------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST .../rows`        | `zeteo.data.write` | `201 { row }` for a body `{ row }`, or `{ rows }` (1 to `MANAGED_MAX_INSERT_ROWS`, 1,000 by default) for a batch, all or none; defaults and keys filled in                 |
| `GET .../rows/:key`    | `zeteo.data.read`  | `200`, the row's granted columns, with `ETag: "v<version>"`; a row outside the caller's read reach is `404`; so is the table when their grants do not reach its key column |
| `PATCH .../rows/:key`  | `zeteo.data.write` | `200`, the row with its new `ETag`; the body names the columns to change                                                                                                   |
| `DELETE .../rows/:key` | `zeteo.data.write` | `204`                                                                                                                                                                      |

`:key` is the primary key's value, URL-encoded, read as the key column's type (`400 invalid_key`).
Values use the wire forms of query results (a date `YYYY-MM-DD`, a timestamp ISO 8601, a number a
JSON number or decimal string). `POST` takes an optional `Idempotency-Key`; `PATCH` and `DELETE` an
optional `If-Match` with the row's `"v<version>"` ETag (`412 precondition_failed` when it differs;
the version sits in the `UPDATE`'s `WHERE`, so the check is atomic and takes no Redis lock). A row
of a batch that fails adds its 0-based `index` to the error.

Errors ([errors.md](errors.md#managed-table-rows)): `422 invalid_value`, `unknown_column`,
`required_column`, `enum_violation`, `reference_not_found`; `409 unique_violation` (names the column),
`row_referenced`, `quota_exceeded`; `503 temporarily_unavailable` (no writer connection free in
time) and `upload_source_busy` (a lock wait over 5 seconds, or a write past its 30-second limit). A
write may name only columns the caller's grants reach (else `422 unknown_column`). A foreign key
value is checked as the caller, one foreign key after another in a fixed order: a parent row they
cannot read and a missing one both answer `422 reference_not_found` naming the column. The foreign
keys themselves are deferred to the end of the write's transaction, so the database's own check
never answers first; when it does fail there (a parent deleted meanwhile), the answer is
`reference_not_found` without a column. Two existence channels are accepted, as in any database: a
duplicate on a unique column answers `409 unique_violation`, and deleting a referenced row or
changing a unique value other rows refer to answers `409 row_referenced`, even when the
conflicting row is hidden from the caller; neither names the row. Database error text never reaches
a caller.

**What a write sees, and when.** A caller's grants, groups, identity values and reporting lines are
resolved before the write's transaction and may be cached for up to 30 seconds, so a grant removed
or a group left can still allow writes for that long. A `POST` with an `Idempotency-Key` answered
once is answered again from the stored response, to the same caller, for 24 hours, without
re-checking their access.

Row writes, single or batch, run on the writer login and are **not audited** (that connection cannot
share a transaction with the audit outbox); schema and relation changes are.

## Storage quota

Managed tables count toward `UPLOAD_QUOTA_BYTES`. The five-minute refresh job measures each owner
with managed writes since the last check and sets `writesBlockedAt` on the owner's upload sources
when over the quota (and clears it when under). While set, inserts and updates are `409
quota_exceeded`; deletes still work. Up to one interval of writes can go over.

A managed table is never loaded: its `lastLoadedAt` is null in the catalogue (`GET
.../tables/:tableId`) and absent from the caller's catalogue and MCP `describe_table`.

## Dashboards and caching

Each managed table has a generation in Redis (`zeteo:tablegen:<tableId>`), moved after every
committed write and schema change. A dashboard run's cache key includes the generation of every
managed table its plan reads (for a merged table, each managed member's), so a write is visible to
the next run instead of after the cache's TTL.
If Redis is down the run skips the cache. Plans now record the tables they read (`tableIds`), and the
whole plan is hashed, so every dashboard cache key changed once at deploy (one cache miss per panel).
Afterwards a plan over no managed table has the same key from run to run, and one over managed tables also carries their
generations.

## The writer role (operators)

Rows are written by a login of its own, `MANAGED_WRITER_URL`, which holds `SELECT`, `INSERT`,
`UPDATE` and `DELETE` on the managed tables only (Zeteo grants them as each table is created) and
`USAGE` on their `zu_*` schemas. It must be a role of its own, not Zeteo's and not the reader, on
Zeteo's database. [`docker/postgres/managed-writer.sql`](../../../docker/postgres/managed-writer.sql)
creates it for local stacks and lists what an operator runs. Zeteo refuses to start when the role is
on another database, is a superuser, bypasses row security, belongs to a role, can use Zeteo's own
schemas, can create roles or databases, replicate, has `CREATE` on any schema, owns any object, can
create temporary tables, or is the reader. The uploads reader is held to the same checks.

| Variable                   | Default | Meaning                                              |
| -------------------------- | ------- | ---------------------------------------------------- |
| `MANAGED_WRITER_URL`       | unset   | The writer role's URL. Unset, managed tables are off |
| `MANAGED_WRITER_POOL_SIZE` | `10`    | 1 to 100. Writer connections per process             |
| `MANAGED_MAX_INSERT_ROWS`  | `1000`  | 1 to 10000. Rows one insert may carry                |

Managed tables hold data that exists nowhere else: see [deployment.md](deployment.md) for backups.

A table transferred with its source ([uploads.md](uploads.md)) moves its write grant to the new
owner; the previous owner, with `keepAccess`, keeps read access only.

## Audit events

`zeteo.managed_table.created` and `.updated`, `zeteo.managed_column.created`, `.updated` and
`.deleted`, `zeteo.managed_relation.created` and `.deleted`; grants' events carry `canWrite`.

## Clients

The SDK (`@zeteo-io/sdk`): `client.rows.insert`, `get`, `update` and `delete`, and on
`client.sources` `createManagedTable`, `changeManagedTable`, `addColumn`, `changeColumn` and
`dropColumn`. It encodes row keys and refuses the keys `.` and `..`, which HTTP clients normalise away
as dot segments. MCP reads work unchanged and `describe_table` shows enum values, the key and whether
the caller may write; there are no MCP write tools yet.

## Not supported yet

Bulk update and delete by `where`, appending a CSV to a managed table, composite keys, `CASCADE` and
`SET NULL`, transactions across tables, writing rows from the UI (it designs tables), MCP write tools.
