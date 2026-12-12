import { db as database } from "../utils/db/index.js";
import type { Prisma } from "../utils/db/prisma.js";
import type { UploadColumnType } from "./types.js";
import { readerRoleName } from "./readerRole.js";
import { createHash, randomBytes } from "crypto";
import { AppError } from "../utils/errors.js";

export { checkUploadsSetup, checkReaderRole } from "./readerRole.js";

/**
 * Where an upload source's data lives: one `zu_<32 hex>` schema per source, in
 * Zeteo's own database, one table per file table, read by the reader role
 * only. Uploads wait as raw text in `STAGING_SCHEMA`, which the reader cannot
 * use. Every identifier in this file's SQL comes from `schemaFor`, a random
 * name made here, or a name checked against `NAME`, and is quoted.
 */

/** The schema of staging tables (migration `upload_sources`). */
export const STAGING_SCHEMA = "zeteo_upload_staging";

type Db = Prisma.TransactionClient;

/** A normalized name: a lowercase letter, then lowercase letters, digits or `_`, at most 63 bytes. */
const NAME = /^[a-z][a-z0-9_]{0,62}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGING_NAME = /^s_[0-9a-f]{32}$/;
/** Postgres's limit on a table's columns. */
const MAX_TABLE_COLUMNS = 1600;
/** Postgres's limit on a statement's bound parameters, with room to spare. */
const MAX_PARAMS = 65_000;
/** How many failing rows a `CastFailedError` names. */
const FAILING_ROWS = 5;

export const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

const checkedName = (name: string): string => {
  if (!NAME.test(name)) throw new Error(`Not a normalized name: ${name}`);
  return name;
};

/** A loaded table not yet swapped in: `<prefix>__load_<12 hex>`. */
const LOADED = /^[a-z][a-z0-9_]{0,43}__load_[0-9a-f]{12}$/;

/**
 * A table's name: normalized, and never shaped like a loaded table, which
 * the stale-load cleanup would take for one and drop.
 */
const checkedTableName = (name: string): string => {
  if (LOADED.test(checkedName(name))) {
    throw new Error(`A table cannot be named like a load: ${name}`);
  }
  return name;
};

/**
 * A staging table's name: `s_`, the creation time in unix seconds (8 hex
 * digits), then 12 random bytes. The time lets housekeeping tell an orphan
 * (no staging row names it) that is old from an upload still in flight.
 */
export const stagingNameAt = (at: Date): string =>
  `s_${Math.floor(at.getTime() / 1000)
    .toString(16)
    .padStart(8, "0")}${randomBytes(12).toString("hex")}`;

/** When a staging table was created, from its name. */
export const stagingCreatedAt = (name: string): Date =>
  new Date(parseInt(checkedStaging(name).slice(2, 10), 16) * 1000);

/** Every table in the staging schema. */
export const listStagingTables = async (tx?: Db): Promise<string[]> =>
  (await database.uploadStorage.listSchemaTables(STAGING_SCHEMA, tx)).filter(
    (n) => STAGING_NAME.test(n)
  );

const checkedStaging = (name: string): string => {
  if (!STAGING_NAME.test(name)) throw new Error(`Not a staging table: ${name}`);
  return name;
};

/** The schema holding an upload source's tables: `zu_` and the id's 32 hex digits. */
export const schemaFor = (sourceId: string): string => {
  if (!UUID.test(sourceId)) throw new Error(`Not a source id: ${sourceId}`);
  return `zu_${sourceId.replace(/-/g, "").toLowerCase()}`;
};

const qualified = (sourceId: string, table: string) =>
  `${quote(schemaFor(sourceId))}.${quote(table)}`;
const stagingTable = (name: string) =>
  `${quote(STAGING_SCHEMA)}.${quote(checkedStaging(name))}`;
/** A staging column: `c<index>`, the 0-based column of the file. */
const stagingColumn = (index: number) => quote(`c${index}`);

/** A value that will not cast to its column's type. */
export class CastFailedError extends AppError {
  constructor(
    public readonly column: string,
    /**
     * The first failing rows, 1-based: rows of the file (its header counted)
     * for a load from an upload; data rows of the table (no header), in the
     * order they were loaded, for a retype or rename, which reloads the
     * stored table.
     */
    public readonly rows: number[],
    /** The table, once the caller knows which. */
    public readonly table?: string
  ) {
    super(
      422,
      "cast_failed",
      table === undefined
        ? `Column "${column}" has values that are not of its type`
        : `Column "${column}" of table "${table}" has values that are not of its type`,
      { details: { ...(table !== undefined && { table }), column, rows } }
    );
    this.name = "CastFailedError";
  }
}

export interface LoadSpec {
  /** The table's normalized name; its load is built as `<name>__load_<random>`. */
  name: string;
  /** The 0-based row of the header, whose rows up to it are not data; null when there is none. */
  headerRow: number | null;
  columns: { index: number; name: string; type: UploadColumnType }[];
}

export interface LoadResult {
  physicalName: string;
  rowCount: number;
}

/**
 * A new staging table of `columnsCount` text columns, `c0`..., and its row
 * numbers, `row_no` (0-based). Unlogged: a crash loses only an upload in
 * flight, which expires anyway.
 */
export const createStagingTable = async (
  columnsCount: number,
  tx?: Db
): Promise<string> => {
  if (
    !Number.isInteger(columnsCount) ||
    columnsCount < 1 ||
    columnsCount > MAX_TABLE_COLUMNS - 1
  ) {
    throw new Error(`A staging table cannot have ${columnsCount} columns`);
  }
  const name = stagingNameAt(new Date());
  const columns = Array.from(
    { length: columnsCount },
    (_, i) => `${stagingColumn(i)} text`
  );
  await database.uploadStorage.createStagingTable(
    stagingTable(name),
    columns,
    tx
  );
  return name;
};

/** Appends rows after those already staged, numbering them on; short rows are padded with null. */
export const appendStagingRows = async (
  name: string,
  rows: (string | null)[][],
  tx?: Db
): Promise<void> => {
  if (rows.length === 0) return;
  const table = stagingTable(name);
  const count = await database.uploadStorage.countColumns(
    `${STAGING_SCHEMA}.${name}`,
    tx
  );
  const width = count - 1;
  const next = await database.uploadStorage.nextRowNo(table, tx);
  const columns = [
    `"row_no"`,
    ...Array.from({ length: width }, (_, i) => stagingColumn(i)),
  ].join(", ");
  const perStatement = Math.max(1, Math.floor(MAX_PARAMS / (width + 1)));
  for (let start = 0; start < rows.length; start += perStatement) {
    const batch = rows.slice(start, start + perStatement);
    const params: (string | number | null)[] = [];
    const tuples = batch.map((row, offset) => {
      if (row.length > width) {
        throw new Error(`Row ${next + start + offset} has ${row.length} cells`);
      }
      const base = params.length;
      params.push(next + start + offset);
      for (let i = 0; i < width; i++) params.push(row[i] ?? null);
      return `(${Array.from(
        { length: width + 1 },
        (_, i) => `$${base + i + 1}${i === 0 ? "::int" : "::text"}`
      ).join(", ")})`;
    });
    await database.uploadStorage.insertRows(table, columns, tuples, params, tx);
  }
};

export const dropStagingTable = async (
  name: string,
  tx?: Db
): Promise<void> => {
  await database.uploadStorage.dropTable(stagingTable(name), tx);
};

/** A staged value trimmed of whitespace, null when empty. */
export const trimmed = (v: string) => `NULLIF(btrim(${v}, E' \\t\\r\\n'), '')`;

/**
 * What each type accepts: ISO 8601 for dates and timestamps, plain decimals
 * (no `NaN`, no `1_000`) for numbers, `true`/`false` in any case. Postgres
 * must also accept the value (`pg_input_is_valid`, Postgres 16 or later),
 * which rules out `2024-02-30` and the like.
 */
const ACCEPTS: Record<
  Exclude<UploadColumnType, "text">,
  { pattern: string; pgType: string }
> = {
  number: {
    pattern: "^[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)([eE][+-]?[0-9]+)?$",
    pgType: "numeric",
  },
  boolean: { pattern: "^(true|false)$", pgType: "boolean" },
  date: { pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$", pgType: "date" },
  timestamp: {
    pattern:
      "^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\\.[0-9]+)?)?)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)?$",
    pgType: "timestamptz",
  },
};

/** The staged value compared: lowercase for booleans. */
const comparable = (type: UploadColumnType, v: string) =>
  type === "boolean" ? `lower(${trimmed(v)})` : trimmed(v);

/** True for a non-empty staged value that will not cast to `type`. */
export const badValue = (
  type: Exclude<UploadColumnType, "text">,
  v: string
) => {
  const { pattern, pgType } = ACCEPTS[type];
  const t = comparable(type, v);
  return `(${t} IS NOT NULL AND NOT (${t} ~ '${pattern}' AND pg_input_is_valid(${t}, '${pgType}')))`;
};

/** The staged value as its column's type; empty is null. */
export const cast = (type: UploadColumnType, v: string) =>
  type === "text"
    ? `NULLIF(${v}, '')`
    : `${comparable(type, v)}::${ACCEPTS[type].pgType}`;

/**
 * Creates the source's schema when missing and lets the reader use it. Nothing
 * in it is readable until `swapIn` grants a table.
 */
export const ensureSourceSchema = async (
  sourceId: string,
  tx?: Db
): Promise<void> => {
  await database.uploadStorage.createSchema(
    quote(schemaFor(sourceId)),
    quote(readerRoleName()),
    tx
  );
};

/** Drops the source's schema and every table in it, waiting for queries reading them to end. */
export const dropSourceSchema = async (
  sourceId: string,
  tx?: Db
): Promise<void> => {
  await database.uploadStorage.dropSchema(quote(schemaFor(sourceId)), tx);
};

/**
 * The part of a table's loads before `__load_`: the name itself when it fits
 * in 44 bytes, else 35 of its bytes and 8 hex of its hash, so two names never
 * share a prefix.
 */
const loadPrefix = (name: string): string =>
  name.length <= 44
    ? name
    : `${name.slice(0, 35)}${createHash("sha256").update(name).digest("hex").slice(0, 8)}`;

/** The source's loaded tables not yet swapped in, those of `name` only when given. */
const loadsIn = async (
  sourceId: string,
  name: string | null,
  tx?: Db
): Promise<string[]> => {
  const tables = await database.uploadStorage.listTableNames(
    schemaFor(sourceId),
    tx
  );
  return tables.filter(
    (t) =>
      LOADED.test(t) &&
      (name === null || t.startsWith(`${loadPrefix(name)}__load_`))
  );
};

/**
 * Drops a table `loadTypedTable` built that will not be swapped in: the
 * caller's way out when its swap fails. Only a loaded table's name is taken.
 */
export const dropLoadedTable = async (
  sourceId: string,
  physicalName: string,
  tx?: Db
): Promise<void> => {
  if (!LOADED.test(physicalName)) {
    throw new Error(`Not a loaded table: ${physicalName}`);
  }
  await database.uploadStorage.dropTable(qualified(sourceId, physicalName), tx);
};

/**
 * Drops every loaded table of the source left by a load that never swapped
 * in (a crash, a timed-out swap). Call it at the start of a source's loads,
 * under the Redis lock that serializes them: no load of that source is then
 * in flight.
 */
export const dropStaleLoads = async (
  sourceId: string,
  tx?: Db
): Promise<void> => {
  for (const t of await loadsIn(sourceId, null, tx)) {
    await dropLoadedTable(sourceId, t, tx);
  }
};

/**
 * Builds a staged table's typed copy, `<name>__load_<random>`, in the
 * source's schema, ready for `swapIn`. Every value is checked before anything
 * is created: the first column (in row order) with a value that will not
 * cast throws `CastFailedError` with its first failing rows, and nothing is
 * left behind.
 *
 * It first drops this table's earlier loads that were never swapped in (they
 * would count against the owner's quota forever). That is safe because the
 * caller serializes a source's loads under a Redis lock; it leaves the loads
 * of the source's other tables alone, which one upload may be holding for a
 * swap of several tables in one transaction. If the swap fails, the caller
 * drops the load with `dropLoadedTable`.
 */
export const loadTypedTable = async (
  sourceId: string,
  staging: string,
  spec: LoadSpec
): Promise<LoadResult> => {
  const table = stagingTable(staging);
  const columns = spec.columns.map((c) => ({
    ...c,
    name: checkedName(c.name),
    value: stagingColumn(c.index),
  }));
  const names = new Set(columns.map((c) => c.name));
  if (names.size !== columns.length || columns.length === 0) {
    throw new Error("A load needs distinct column names");
  }
  if (
    spec.headerRow !== null &&
    (!Number.isInteger(spec.headerRow) || spec.headerRow < 0)
  ) {
    throw new Error(`Not a header row: ${spec.headerRow}`);
  }
  // Room for the suffix within Postgres's 63 bytes; names are ASCII.
  const physicalName = `${loadPrefix(checkedTableName(spec.name))}__load_${randomBytes(6).toString("hex")}`;
  const firstDataRow = spec.headerRow === null ? 0 : spec.headerRow + 1;
  const typed = columns.flatMap((c) =>
    c.type === "text" ? [] : [{ ...c, type: c.type }]
  );

  for (const stale of await loadsIn(sourceId, spec.name)) {
    await dropLoadedTable(sourceId, stale);
  }

  const result = await database.uploadStorage.loadTyped({
    staging: table,
    firstDataRow,
    badValues: typed.map((c) => badValue(c.type, c.value)),
    failingRows: FAILING_ROWS,
    schema: quote(schemaFor(sourceId)),
    reader: quote(readerRoleName()),
    target: qualified(sourceId, physicalName),
    columnDefs: columns
      .map((c) => `${quote(c.name)} ${pgTypeOf(c.type)}`)
      .join(", "),
    insertColumns: columns.map((c) => quote(c.name)).join(", "),
    selectCasts: columns.map((c) => cast(c.type, c.value)).join(", "),
  });
  if ("failed" in result) {
    throw new CastFailedError(
      typed[result.failed.badIndex].name,
      result.failed.rowNos.map((n) => n + 1)
    );
  }
  return { physicalName, rowCount: result.loaded.rowCount };
};

const pgTypeOf = (type: UploadColumnType) =>
  type === "text" ? "text" : ACCEPTS[type].pgType;

/**
 * Puts a loaded table in place of `tableName`, inside the caller's
 * transaction (which also updates the catalogue): drops the old table,
 * renames the new one and lets the reader select from it. The drop waits for
 * queries reading the old table to end; queries arriving meanwhile wait, then
 * read the new one. No reader sees the table missing, empty or partial.
 */
export const swapIn = async (
  tx: Prisma.TransactionClient,
  sourceId: string,
  tableName: string,
  physicalName: string
): Promise<void> => {
  const name = checkedTableName(tableName);
  if (!LOADED.test(physicalName)) {
    throw new Error(`Not a loaded table: ${physicalName}`);
  }
  await database.uploadStorage.swapTable(
    tx,
    {
      table: qualified(sourceId, name),
      loaded: qualified(sourceId, physicalName),
      name: quote(name),
    },
    quote(readerRoleName())
  );
};

/** Bytes stored for the owner's upload sources that are not archived, indexes and TOAST included. */
export const storedBytes = async (ownerId: string, tx?: Db): Promise<number> =>
  database.uploadStorage.storedBytesOfOwner(ownerId, tx);

/**
 * Copies a stored table into a new staging table, every value as text in the
 * form a load accepts back (ISO dates, timestamps in UTC with their offset),
 * `columns` in order as `c0`... and rows numbered from 0 in the table's scan
 * order, which is the order of its last load (a load inserts in file order
 * and stored tables are never updated): the source of a reload that changes a
 * column's type or name, loaded with no header, so a `cast_failed` names
 * 1-based data rows. The caller drops it with `dropStagingTable`.
 */
export const stageStoredTable = async (
  sourceId: string,
  tableName: string,
  columns: string[]
): Promise<string> => {
  const table = qualified(sourceId, checkedTableName(tableName));
  if (columns.length === 0) throw new Error("A table needs a column");
  const name = await createStagingTable(columns.length);
  try {
    await database.uploadStorage.copyToStaging({
      staging: stagingTable(name),
      stagingColumns: columns.map((_, i) => stagingColumn(i)).join(", "),
      source: table,
      selectExprs: columns
        .map((c) => `${quote(checkedName(c))}::text`)
        .join(", "),
    });
  } catch (err) {
    await dropStagingTable(name);
    throw err;
  }
  return name;
};

/**
 * Up to `limit` staged rows from `fromRow` (0-based `row_no`), each holding
 * the cells of `indexes` in that order.
 */
export const readStagingRows = async (
  name: string,
  fromRow: number,
  limit: number,
  indexes: number[],
  tx?: Db
): Promise<(string | null)[][]> => {
  if (indexes.length === 0) return [];
  return database.uploadStorage.readStagedCells(
    stagingTable(name),
    indexes.map((i) => stagingColumn(i)).join(", "),
    fromRow,
    limit,
    tx
  );
};

/** Drops a stored table inside the caller's transaction, waiting for queries reading it to end. */
export const dropStoredTable = async (
  tx: Prisma.TransactionClient,
  sourceId: string,
  tableName: string
): Promise<void> => {
  await database.uploadStorage.dropTable(
    qualified(sourceId, checkedTableName(tableName)),
    tx
  );
};

/** Bytes stored for each of these sources (0 for one with no schema), indexes and TOAST included. */
export const sourceStoredBytes = async (
  sourceIds: string[],
  tx?: Db
): Promise<Map<string, number>> => {
  const bytes = new Map(sourceIds.map((id) => [id, 0]));
  if (sourceIds.length === 0) return bytes;
  const schemas = new Map(sourceIds.map((id) => [schemaFor(id), id]));
  const rows = await database.uploadStorage.storedBytesOfSchemas(
    [...schemas.keys()],
    tx
  );
  for (const row of rows) bytes.set(schemas.get(row.schema)!, row.bytes);
  return bytes;
};
