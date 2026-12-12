import { badValue, quote, trimmed } from "../uploads/storage.js";
import { escapeLiteral } from "../uploads/mergedSql.js";
import type { ManagedType } from "./types.js";

/**
 * The queries a schema change runs before its `ALTER`, in the same
 * transaction: they count the rows that would break it and name the first few.
 * Identifiers are quoted and values are escaped literals.
 */

/** Distinct offending values named in an error. */
export const SAMPLE_LIMIT = 10;

const from = (schema: string, table: string) =>
  `${quote(schema)}.${quote(table)}`;

const UUID_RE =
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

export interface Check {
  /** `SELECT count(*)::int AS n`. */
  count: string;
  /** `SELECT <value>::text AS v`, up to ten distinct values; null when there are none to show. */
  values: string | null;
}

export const nullsCheck = (
  schema: string,
  table: string,
  column: string
): Check => ({
  count: `SELECT count(*)::int AS n FROM ${from(schema, table)} WHERE ${quote(column)} IS NULL`,
  values: null,
});

/** Rows sharing a non-null value with another row. */
export const duplicatesCheck = (
  schema: string,
  table: string,
  column: string
): Check => {
  const c = quote(column);
  const t = from(schema, table);
  return {
    count: `SELECT count(*)::int AS n FROM ${t} WHERE ${c} IN (SELECT ${c} FROM ${t} WHERE ${c} IS NOT NULL GROUP BY ${c} HAVING count(*) > 1)`,
    values: `SELECT ${c}::text AS v FROM ${t} WHERE ${c} IS NOT NULL GROUP BY ${c} HAVING count(*) > 1 ORDER BY 1 LIMIT ${SAMPLE_LIMIT}`,
  };
};

/**
 * Rows whose `expression` (a value the column will hold after a change, built
 * from quoted names and escaped literals only) repeats another row's.
 */
export const expressionDuplicatesCheck = (
  schema: string,
  table: string,
  expression: string
): Check => {
  const repeated = `SELECT ${expression} AS v, count(*) AS n FROM ${from(schema, table)} WHERE (${expression}) IS NOT NULL GROUP BY 1 HAVING count(*) > 1`;
  return {
    count: `SELECT coalesce(sum(n), 0)::int AS n FROM (${repeated}) d`,
    values: `SELECT v::text AS v FROM (${repeated}) d ORDER BY d.v LIMIT ${SAMPLE_LIMIT}`,
  };
};

/** The value `renameEnumValuesSql` leaves in `column`. */
export const renamedValueSql = (
  column: string,
  renames: Record<string, string>
): string => {
  const c = quote(column);
  return `CASE ${c} ${Object.entries(renames)
    .map(([o, n]) => `WHEN ${escapeLiteral(o)} THEN ${escapeLiteral(n)}`)
    .join(" ")} ELSE ${c} END`;
};

/** Rows holding a value other than `allowed`. */
export const outsideEnumCheck = (
  schema: string,
  table: string,
  column: string,
  allowed: string[]
): Check => {
  const c = quote(column);
  const t = from(schema, table);
  const where = `${c} IS NOT NULL AND ${c} NOT IN (${allowed.map(escapeLiteral).join(", ")})`;
  return {
    count: `SELECT count(*)::int AS n FROM ${t} WHERE ${where}`,
    values: `SELECT DISTINCT ${c}::text AS v FROM ${t} WHERE ${where} ORDER BY 1 LIMIT ${SAMPLE_LIMIT}`,
  };
};

export const valueCountCheck = (
  schema: string,
  table: string,
  column: string,
  value: string
): string =>
  `SELECT count(*)::int AS n FROM ${from(schema, table)} WHERE ${quote(column)} = ${escapeLiteral(value)}`;

/** `UPDATE` renaming enum values in one statement, so a chain (a to b, b to c) does not collide. */
export const renameEnumValuesSql = (
  schema: string,
  table: string,
  column: string,
  renames: Record<string, string>
): string => {
  const c = quote(column);
  const olds = Object.keys(renames);
  return `UPDATE ${from(schema, table)} SET ${c} = CASE ${c} ${olds
    .map((o) => `WHEN ${escapeLiteral(o)} THEN ${escapeLiteral(renames[o]!)}`)
    .join(
      " "
    )} END, "version" = "version" + 1, "updated_at" = now() WHERE ${c} IN (${olds.map(escapeLiteral).join(", ")})`;
};

/**
 * The keys of the first rows whose value will not cast to `type` the way a
 * retype casts it, or, in a not-null column, would become null (an empty
 * string).
 */
export const castFailuresSql = (
  schema: string,
  table: string,
  column: string,
  type: Exclude<ManagedType, "text">,
  nullable: boolean,
  keyColumn: string
): { count: string; keys: string } => {
  const v = `${quote(column)}::text`;
  const bad =
    type === "uuid"
      ? `(NULLIF(btrim(${v}), '') IS NOT NULL AND NOT (lower(btrim(${v})) ~ ${escapeLiteral(UUID_RE)}))`
      : badValue(type, v);
  const where = nullable ? bad : `(${bad} OR ${trimmed(v)} IS NULL)`;
  const t = from(schema, table);
  return {
    count: `SELECT count(*)::int AS n FROM ${t} WHERE ${where}`,
    keys: `SELECT ${quote(keyColumn)}::text AS v FROM ${t} WHERE ${where} ORDER BY ${quote(keyColumn)} LIMIT ${SAMPLE_LIMIT}`,
  };
};

export const hasRowsSql = (schema: string, table: string): string =>
  `SELECT count(*)::int AS n FROM (SELECT 1 FROM ${from(schema, table)} LIMIT 1) t`;

/** Rows whose non-null value has no match in the referenced column. */
export const orphansCheck = (
  schema: string,
  table: string,
  column: string,
  parentTable: string,
  parentColumn: string
): string =>
  `SELECT count(*)::int AS n FROM ${from(schema, table)} f WHERE f.${quote(column)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${from(schema, parentTable)} p WHERE p.${quote(parentColumn)} = f.${quote(column)})`;
