/** A row of a managed table, by column name, in the wire forms of query results (a date `YYYY-MM-DD`, a timestamp ISO 8601, a number a JSON number or a decimal string). Reads carry the system columns `id`, `version`, `created_at` and `updated_at` as well. */
export type Row = Record<string, unknown>;

/** A row's primary key as the path takes it: a number as a plain decimal, a uuid in any case. */
export type RowKey = string | number;

/**
 * A row with its version. `version` is the ETag, to send back as `ifMatch`; it
 * is kept apart from `row`, whose own `version` column is the number that the
 * ETag is made from.
 */
export interface VersionedRow {
  row: Row;
  version: string;
}
