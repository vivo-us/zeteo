import { postgresDialect } from "../adapters/sql/dialects/postgres.js";
import type { CallerAccess } from "../grants/access.js";
import type { Calendar } from "../calendar/calendar.js";
import { ReferenceNotFoundError } from "./errors.js";
import { sql, type RawBuilder } from "kysely";
import { reachCondition } from "./ruleSql.js";
import { constraintName } from "./ddl.js";
import { db } from "../utils/db/index.js";
import type pg from "pg";

/**
 * Foreign key values checked as the caller: a parent row must exist and be
 * one the caller may read (a grant reaching the parent table and its key
 * column, and their row rule there). A hidden parent and a missing one both
 * answer `422 reference_not_found` with the column, so a write never tells
 * whether a row the caller cannot read exists. The real foreign key still
 * guards against a parent deleted in between.
 */

/** The physical types a foreign key's values are compared as. */
const COMPARABLE = new Set([
  "text",
  "numeric",
  "boolean",
  "date",
  "timestamp with time zone",
  "bigint",
  "integer",
]);

/** One enforced foreign key of a table, ready to check: `parent` null when the caller can see no parent row. */
export interface Reference {
  column: string;
  parent: {
    schema: string;
    table: string;
    column: string;
    type: string;
    condition: RawBuilder<boolean>;
  } | null;
}

const ALIAS = "p";

/**
 * The enforced foreign keys from `table`, each with the caller's read reach
 * on its parent resolved. Reads the catalogue and resolves rules, so call it
 * before opening the write's transaction.
 */
export const prepareReferences = async (
  access: CallerAccess,
  table: { id: string; sourceId: string },
  context: { now: Date; calendar: Calendar }
): Promise<Reference[]> => {
  const relations = (await db.catalog.listRelationsFrom(table.id)).filter(
    (r) =>
      r.enforced &&
      r.missingSince === null &&
      r.fromColumns.length === 1 &&
      r.toColumns.length === 1
  );
  const references: Reference[] = [];
  for (const relation of relations) {
    const column = relation.fromColumns[0]!;
    const parent = await db.uploadSources.findLiveTableWithColumns(
      table.sourceId,
      relation.toTableId
    );
    const target = parent?.columns.find(
      (c) => c.name === relation.toColumns[0] && c.missingSince === null
    );
    if (!parent || !target || !access.allows(parent.id, target.id)) {
      references.push({ column, parent: null });
      continue;
    }
    const condition = reachCondition(
      access.rowRule(parent.id),
      parent.name,
      ALIAS,
      context
    );
    // An identity key is a bigint stored as `numeric` in the catalogue; the two compare.
    const type = target.nativeType;
    if (!COMPARABLE.has(type)) {
      throw new Error(`A foreign key's target has an unexpected type: ${type}`);
    }
    references.push({
      column,
      parent:
        condition === "never"
          ? null
          : {
              schema: parent.schemaName,
              table: parent.name,
              column: target.name,
              type,
              condition,
            },
    });
  }
  return references;
};

/**
 * Checks the foreign key values of `rows` (as stored, every column as text)
 * inside the write's transaction: one query per foreign key column, all its
 * distinct values at once with `= ANY`, under the parent's read reach. With
 * `written`, only the foreign keys of those columns (a PATCH's).
 */
export const checkReferences = async (
  client: pg.PoolClient,
  references: Reference[],
  rows: Record<string, string | null>[],
  written?: ReadonlySet<string>
): Promise<void> => {
  for (const ref of references) {
    if (written && !written.has(ref.column)) continue;
    const values = [
      ...new Set(
        rows
          .map((r) => r[ref.column])
          .filter((v): v is string => v !== null && v !== undefined)
      ),
    ];
    if (values.length === 0) continue;
    if (!ref.parent) throw new ReferenceNotFoundError(ref.column);
    const { schema, table, column, type, condition } = ref.parent;
    const array = sql.raw(`${type}[]`);
    const query = sql<{ wanted: string; found: string }>`SELECT
      (SELECT count(DISTINCT v) FROM unnest(${values}::${array}) AS u(v)) AS wanted,
      (SELECT count(DISTINCT ${sql.id(ALIAS, column)}) FROM ${sql.id(schema, table)} AS ${sql.id(ALIAS)}
        WHERE ${sql.id(ALIAS, column)} = ANY(${values}::${array}) AND (${condition})) AS found`.compile(
      postgresDialect.kysely
    );
    const { rows: counts } = await client.query<{
      wanted: string;
      found: string;
    }>(query.sql, [...query.parameters]);
    const [count] = counts;
    if (!count || Number(count.found) < Number(count.wanted)) {
      throw new ReferenceNotFoundError(ref.column);
    }
  }
};

/**
 * The constraint names of the foreign keys that point into `tableId`: an
 * update of a value one of them uses is refused by the database as a row
 * still referenced. Read before the write's transaction.
 */
export const incomingForeignKeys = async (
  tableId: string
): Promise<ReadonlySet<string>> =>
  new Set(
    (await db.catalog.listRelationsTo(tableId))
      .filter((r) => r.enforced && r.missingSince === null)
      .map((r) => constraintName(r.id, null, "fk"))
  );
