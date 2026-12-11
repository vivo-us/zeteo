import { prisma, type Prisma } from "./prisma.js";

// Where upload sources' data lives: a `zu_<id>` schema per source, and the
// staging schema. Every identifier and SQL fragment passed in is built by the
// upload domain from names it has checked and quoted (`uploads/storage.ts`);
// values are always bound parameters.

type Client = Prisma.TransactionClient;
const clientOf = (tx?: Client): Client => tx ?? prisma;

/** A load's transaction: a million rows of wide text take a while to cast. */
const LOAD_TIMEOUT_MS = 600_000;

/** The names of the tables in `schema` (an unquoted schema name). */
export const listTableNames = async (
  schema: string,
  tx?: Client
): Promise<string[]> => {
  const rows = await clientOf(tx).$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = ${schema}`;
  return rows.map((r) => r.tablename);
};

/** The names of the tables `information_schema` shows in `schema`. */
export const listSchemaTables = async (
  schema: string,
  tx?: Client
): Promise<string[]> => {
  const rows = await clientOf(tx).$queryRawUnsafe<
    Array<{ table_name: string }>
  >(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = $1`,
    schema
  );
  return rows.map((r) => r.table_name);
};

/** Creates an unlogged staging table of the row numbers `row_no` and `columnDefs` (quoted names and types). */
export const createStagingTable = async (
  table: string,
  columnDefs: string[],
  tx?: Client
): Promise<void> => {
  await clientOf(tx).$executeRawUnsafe(
    `CREATE UNLOGGED TABLE ${table} ("row_no" integer PRIMARY KEY, ${columnDefs.join(", ")})`
  );
};

/** How many columns the table has, the row numbers included; `regclass` is `schema.table`. */
export const countColumns = async (
  regclass: string,
  tx?: Client
): Promise<number> => {
  const [{ count }] = await clientOf(tx).$queryRawUnsafe<
    Array<{ count: number }>
  >(
    `SELECT count(*)::int AS count FROM pg_attribute
     WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped`,
    regclass
  );
  return count;
};

/** The row number after the last of the table. */
export const nextRowNo = async (
  table: string,
  tx?: Client
): Promise<number> => {
  const [{ next }] = await clientOf(tx).$queryRawUnsafe<
    Array<{ next: number }>
  >(`SELECT coalesce(max("row_no") + 1, 0)::int AS next FROM ${table}`);
  return next;
};

/** Inserts one batch: `tuples` are placeholder lists over `params`. */
export const insertRows = async (
  table: string,
  columns: string,
  tuples: string[],
  params: (string | number | null)[],
  tx?: Client
): Promise<void> => {
  await clientOf(tx).$executeRawUnsafe(
    `INSERT INTO ${table} (${columns}) VALUES ${tuples.join(", ")}`,
    ...params
  );
};

export const dropTable = async (table: string, tx?: Client): Promise<void> => {
  await clientOf(tx).$executeRawUnsafe(`DROP TABLE IF EXISTS ${table}`);
};

/** Creates the schema when missing and lets the reader role use it. */
export const createSchema = async (
  schema: string,
  reader: string,
  tx?: Client
): Promise<void> => {
  const c = clientOf(tx);
  await c.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await c.$executeRawUnsafe(`GRANT USAGE ON SCHEMA ${schema} TO ${reader}`);
};

/** Drops the schema and every table in it, waiting for queries reading them to end. */
export const dropSchema = async (
  schema: string,
  tx?: Client
): Promise<void> => {
  await clientOf(tx).$executeRawUnsafe(
    `DROP SCHEMA IF EXISTS ${schema} CASCADE`
  );
};

/**
 * Puts a loaded table in place of `table` in the caller's transaction: drops
 * the old one, renames the loaded one to `name` and lets the reader select
 * from it. `table` is the qualified name, `name` the quoted bare one.
 */
export const swapTable = async (
  tx: Client,
  swap: { table: string; loaded: string; name: string },
  reader: string
): Promise<void> => {
  await tx.$executeRawUnsafe(`DROP TABLE IF EXISTS ${swap.table}`);
  await tx.$executeRawUnsafe(
    `ALTER TABLE ${swap.loaded} RENAME TO ${swap.name}`
  );
  await tx.$executeRawUnsafe(`GRANT SELECT ON ${swap.table} TO ${reader}`);
};

/** The staged cells of `selectCells` (a quoted column list) from `fromRow` (0-based `row_no`), up to `limit` rows. */
export const readStagedCells = async (
  table: string,
  selectCells: string,
  fromRow: number,
  limit: number,
  tx?: Client
): Promise<(string | null)[][]> => {
  const rows = await clientOf(tx).$queryRawUnsafe<
    Array<{ cells: (string | null)[] }>
  >(
    `SELECT ARRAY[${selectCells}]::text[] AS cells
     FROM ${table}
     WHERE "row_no" >= $1 ORDER BY "row_no" LIMIT $2`,
    fromRow,
    limit
  );
  return rows.map((r) => r.cells);
};

export interface TypedLoad {
  /** The qualified staging table. */
  staging: string;
  firstDataRow: number;
  /** The test of each typed column, true for a value that will not cast, in column order. */
  badValues: string[];
  failingRows: number;
  /** The quoted schema to create, and the reader allowed to use it. */
  schema: string;
  reader: string;
  /** The qualified table to create, its column definitions, and the insert's column list and casts. */
  target: string;
  columnDefs: string;
  insertColumns: string;
  selectCasts: string;
}

/**
 * Builds a staged table's typed copy in one transaction. Every value is
 * checked before anything is created: the first typed column (in row order)
 * with a value that will not cast answers `failed`, with its index among
 * `badValues` and its first failing `row_no`s, and nothing is left behind.
 */
export const loadTyped = (
  spec: TypedLoad
): Promise<
  | { failed: { badIndex: number; rowNos: number[] } }
  | { loaded: { rowCount: number } }
> =>
  prisma.$transaction(
    async (tx) => {
      // Fixed parsing whatever the role's or server's settings: ISO dates,
      // and a timestamp without an offset is UTC.
      await tx.$executeRawUnsafe(`SET LOCAL datestyle = 'ISO, YMD'`);
      await tx.$executeRawUnsafe(`SET LOCAL timezone = 'UTC'`);

      if (spec.badValues.length > 0) {
        const [first] = await tx.$queryRawUnsafe<Array<{ col: number }>>(
          `SELECT CASE ${spec.badValues
            .map((bad, i) => `WHEN ${bad} THEN ${i}`)
            .join(" ")} END AS col
           FROM ${spec.staging}
           WHERE "row_no" >= $1 AND (${spec.badValues.join(" OR ")})
           ORDER BY "row_no" LIMIT 1`,
          spec.firstDataRow
        );
        if (first) {
          const failing = await tx.$queryRawUnsafe<Array<{ row_no: number }>>(
            `SELECT "row_no" FROM ${spec.staging}
             WHERE "row_no" >= $1 AND ${spec.badValues[first.col]}
             ORDER BY "row_no" LIMIT ${Math.floor(spec.failingRows)}`,
            spec.firstDataRow
          );
          return {
            failed: {
              badIndex: first.col,
              rowNos: failing.map((r) => r.row_no),
            },
          };
        }
      }

      await createSchema(spec.schema, spec.reader, tx);
      await tx.$executeRawUnsafe(
        `CREATE TABLE ${spec.target} (${spec.columnDefs})`
      );
      const rowCount = await tx.$executeRawUnsafe(
        `INSERT INTO ${spec.target} (${spec.insertColumns})
         SELECT ${spec.selectCasts}
         FROM ${spec.staging} WHERE "row_no" >= $1 ORDER BY "row_no"`,
        spec.firstDataRow
      );
      return { loaded: { rowCount } };
    },
    { timeout: LOAD_TIMEOUT_MS }
  );

/**
 * Copies a stored table into a staging table in one transaction, `selectExprs`
 * giving each staged column (as text, in the form a load accepts back).
 */
export const copyToStaging = (spec: {
  staging: string;
  stagingColumns: string;
  source: string;
  selectExprs: string;
}): Promise<void> =>
  prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL datestyle = 'ISO, YMD'`);
      await tx.$executeRawUnsafe(`SET LOCAL timezone = 'UTC'`);
      await tx.$executeRawUnsafe(
        `INSERT INTO ${spec.staging} ("row_no", ${spec.stagingColumns})
         SELECT (row_number() OVER ()) - 1, ${spec.selectExprs}
         FROM ${spec.source}`
      );
    },
    { timeout: LOAD_TIMEOUT_MS }
  );

/** Bytes stored for the owner's upload sources that are not archived, indexes and TOAST included. */
export const storedBytesOfOwner = async (
  ownerId: string,
  tx?: Client
): Promise<number> => {
  const [{ bytes }] = await clientOf(tx).$queryRaw<Array<{ bytes: bigint }>>`
    SELECT coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint AS bytes
    FROM "sources"."sources" s
    JOIN pg_namespace n ON n.nspname = 'zu_' || replace(s.id::text, '-', '')
    JOIN pg_class c ON c.relnamespace = n.oid AND c.relkind = 'r'
    WHERE s.owner_id = ${ownerId}::uuid
      AND s.type = 'upload'
      AND s.archived_at IS NULL`;
  return Number(bytes);
};

/** Bytes stored in each of the schemas (those without one are absent), indexes and TOAST included. */
export const storedBytesOfSchemas = async (
  schemas: string[],
  tx?: Client
): Promise<{ schema: string; bytes: number }[]> => {
  const rows = await clientOf(tx).$queryRaw<
    Array<{ schema: string; bytes: bigint }>
  >`
    SELECT n.nspname AS schema, coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint AS bytes
    FROM pg_namespace n
    JOIN pg_class c ON c.relnamespace = n.oid AND c.relkind = 'r'
    WHERE n.nspname = ANY(${schemas}::text[])
    GROUP BY n.nspname`;
  return rows.map((r) => ({ schema: r.schema, bytes: Number(r.bytes) }));
};

/**
 * Takes the owner's quota lock, a transaction-scoped advisory lock: the check
 * and the commit of every change that adds to an owner's data take turns.
 */
export const lockQuota = async (ownerId: string, tx: Client): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`zeteo:upload-quota:${ownerId}`}, 0))`;
};

/** Sets the transaction's `lock_timeout`; `ms` is a number of the caller's own. */
export const setLockTimeout = async (ms: number, tx: Client): Promise<void> => {
  // SET takes no parameters.
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${Math.floor(ms)}`);
};

// ---- merged views ----------------------------------------------------------

export const listViewNames = async (
  schema: string,
  tx: Client
): Promise<string[]> =>
  (
    await tx.$queryRaw<{ viewname: string }[]>`
      SELECT viewname FROM pg_views WHERE schemaname = ${schema}
      ORDER BY viewname`
  ).map((v) => v.viewname);

export const dropView = async (view: string, tx: Client): Promise<void> => {
  await tx.$executeRawUnsafe(`DROP VIEW IF EXISTS ${view}`);
};

/** Creates a view from its `CREATE VIEW` statement and lets the reader select from it. */
export const createView = async (
  createSql: string,
  view: string,
  reader: string,
  tx: Client
): Promise<void> => {
  await tx.$executeRawUnsafe(createSql);
  await tx.$executeRawUnsafe(`GRANT SELECT ON ${view} TO ${reader}`);
};

// ---- start-up checks -------------------------------------------------------

export const currentDatabase = async (): Promise<string> => {
  const [{ db }] = await prisma.$queryRaw<Array<{ db: string }>>`
    SELECT current_database() AS db`;
  return db;
};

export const ownDatabaseFacts = async (): Promise<{
  database: string;
  versionNum: number;
  canCreate: boolean;
}> => {
  const [own] = await prisma.$queryRaw<
    Array<{ database: string; version_num: number; can_create: boolean }>
  >`
    SELECT current_database() AS database,
           current_setting('server_version_num')::int AS version_num,
           has_database_privilege(current_database(), 'CREATE') AS can_create`;
  return {
    database: own.database,
    versionNum: own.version_num,
    canCreate: own.can_create,
  };
};

/** Runs each statement in order; the managed-table DDL builders (`managed/ddl.ts`) quote every identifier and literal. */
export const runStatements = async (
  statements: string[],
  tx: Client
): Promise<void> => {
  for (const sql of statements) await tx.$executeRawUnsafe(sql);
};

/** Runs one read, a managed table's pre-change check, and returns its rows. */
export const queryRows = <T>(sql: string, tx: Client): Promise<T[]> =>
  tx.$queryRawUnsafe<T[]>(sql);
