import { prisma, type Prisma } from "./prisma.js";
import {
  Prisma as PrismaRuntime,
  type Measure,
  type Metric,
  type Source,
  type SourceColumn,
  type SourceTable,
} from "../../../prisma/generated/client/index.js";

// What the upload domain reads and writes of the catalogue (sources, their
// tables and columns), of the owner grants on those tables, and of a source's
// measures: one file for the family, as the tables are used together.

type Client = Prisma.TransactionClient;
const clientOf = (tx?: Client): Client => tx ?? prisma;

export type TableWithColumns = SourceTable & { columns: SourceColumn[] };

// ---- sources ---------------------------------------------------------------

/** The source's `type` and `ownerId`, or null for none. */
export const findOwnership = (
  id: string,
  tx?: Client
): Promise<Pick<Source, "type" | "ownerId"> | null> =>
  clientOf(tx).source.findUnique({
    where: { id },
    select: { type: true, ownerId: true },
  });

/** The source's `type`, `ownerId` and `archivedAt`, or null for none. */
export const findStatus = (
  id: string,
  tx?: Client
): Promise<Pick<Source, "type" | "ownerId" | "archivedAt"> | null> =>
  clientOf(tx).source.findUnique({
    where: { id },
    select: { type: true, ownerId: true, archivedAt: true },
  });

/** Locks the source's row against a change (`FOR UPDATE`) and reads it. */
export const lockForUpdate = async (
  id: string,
  tx: Client
): Promise<Source | null> => {
  await tx.$queryRaw`SELECT "id" FROM "sources"."sources" WHERE "id" = ${id}::uuid FOR UPDATE`;
  return tx.source.findUnique({ where: { id } });
};

/** Locks the source's row against a transfer (`FOR SHARE`) and reads its ownership. */
export const lockForShare = async (
  id: string,
  tx: Client
): Promise<Pick<Source, "type" | "ownerId"> | null> => {
  await tx.$queryRaw`SELECT "id" FROM "sources"."sources" WHERE "id" = ${id}::uuid FOR SHARE`;
  return tx.source.findUnique({
    where: { id },
    select: { type: true, ownerId: true },
  });
};

export const createSource = (
  data: Prisma.SourceUncheckedCreateInput,
  tx?: Client
): Promise<Source> => clientOf(tx).source.create({ data });

export const updateSource = (
  id: string,
  data: Prisma.SourceUncheckedUpdateInput & { updatedBy: string },
  tx?: Client
): Promise<Source> => clientOf(tx).source.update({ where: { id }, data });

/** What a sync records on the source; not an edit, so `updatedBy` stays. */
export const recordSync = (
  id: string,
  data: Pick<
    Prisma.SourceUncheckedUpdateInput,
    "lastSyncAttemptAt" | "lastSyncError" | "lastRefreshedAt" | "status"
  >,
  tx?: Client
): Promise<Source> => clientOf(tx).source.update({ where: { id }, data });

/** Marks the source's live tables and, with them, its live columns missing. */
export const markTablesMissing = async (
  sourceId: string,
  now: Date,
  tx?: Client
): Promise<void> => {
  const c = clientOf(tx);
  await c.sourceTable.updateMany({
    where: { sourceId, missingSince: null },
    data: { missingSince: now },
  });
  await c.sourceColumn.updateMany({
    where: { table: { sourceId }, missingSince: null },
    data: { missingSince: now },
  });
};

// ---- tables ----------------------------------------------------------------

export const findTableById = (id: string, tx?: Client): Promise<SourceTable> =>
  clientOf(tx).sourceTable.findUniqueOrThrow({ where: { id } });

/** The table's `origin`, read again for the current value. */
export const findTableOrigin = (
  id: string,
  tx?: Client
): Promise<Pick<SourceTable, "origin">> =>
  clientOf(tx).sourceTable.findUniqueOrThrow({
    where: { id },
    select: { origin: true },
  });

/** A table of the source, missing or not, or null. */
export const findTable = (
  sourceId: string,
  tableId: string,
  tx?: Client
): Promise<SourceTable | null> =>
  clientOf(tx).sourceTable.findFirst({ where: { id: tableId, sourceId } });

/** A table of the source that is not missing, or null. */
export const findLiveTable = (
  sourceId: string,
  tableId: string,
  tx?: Client
): Promise<SourceTable | null> =>
  clientOf(tx).sourceTable.findFirst({
    where: { id: tableId, sourceId, missingSince: null },
  });

/** A table of the source that is not missing, with its columns by position, or null. */
export const findLiveTableWithColumns = (
  sourceId: string,
  tableId: string,
  tx?: Client
): Promise<TableWithColumns | null> =>
  clientOf(tx).sourceTable.findFirst({
    where: { id: tableId, sourceId, missingSince: null },
    include: { columns: { orderBy: { position: "asc" } } },
  });

/** A table of the source, missing or not, with its columns, or null. */
export const findTableWithColumns = (
  sourceId: string,
  tableId: string,
  tx?: Client
): Promise<TableWithColumns | null> =>
  clientOf(tx).sourceTable.findFirst({
    where: { id: tableId, sourceId },
    include: { columns: true },
  });

/** The source's tables of `ids` with their columns (missing ones included). */
export const listTablesWithColumns = (
  sourceId: string,
  ids: string[],
  tx?: Client
): Promise<TableWithColumns[]> =>
  clientOf(tx).sourceTable.findMany({
    where: { sourceId, id: { in: ids } },
    include: { columns: true },
  });

/** All the source's tables, by name, with their columns by position. */
export const listAllTablesWithColumns = (
  sourceId: string,
  tx?: Client
): Promise<TableWithColumns[]> =>
  clientOf(tx).sourceTable.findMany({
    where: { sourceId },
    include: { columns: { orderBy: { position: "asc" } } },
    orderBy: { name: "asc" },
  });

/** The ids of all the source's tables. */
export const listTableIds = async (
  sourceId: string,
  tx?: Client
): Promise<string[]> =>
  (
    await clientOf(tx).sourceTable.findMany({
      where: { sourceId },
      select: { id: true },
    })
  ).map((t) => t.id);

/** The source's tables that are not missing: id, name and origin. */
export const listLiveTableOrigins = (
  sourceId: string,
  tx?: Client
): Promise<Pick<SourceTable, "id" | "name" | "origin">[]> =>
  clientOf(tx).sourceTable.findMany({
    where: { sourceId, missingSince: null },
    select: { id: true, name: true, origin: true },
  });

/** The source's tables that are not missing: origin and last sync. */
export const listLiveTableSyncs = (
  sourceId: string,
  tx?: Client
): Promise<Pick<SourceTable, "origin" | "lastSyncedAt">[]> =>
  clientOf(tx).sourceTable.findMany({
    where: { sourceId, missingSince: null },
    select: { origin: true, lastSyncedAt: true },
  });

/** The source's tables named any of `names`. */
export const listTablesNamed = (
  sourceId: string,
  names: string[],
  tx?: Client
): Promise<SourceTable[]> =>
  clientOf(tx).sourceTable.findMany({
    where: { sourceId, name: { in: names } },
  });

/** A table of the source named `name`, other than `exceptId`, or null. */
export const findTableNamed = (
  sourceId: string,
  name: string,
  exceptId?: string,
  tx?: Client
): Promise<SourceTable | null> =>
  clientOf(tx).sourceTable.findFirst({
    where: {
      sourceId,
      name,
      ...(exceptId !== undefined && { NOT: { id: exceptId } }),
    },
  });

/** The source's live merged tables, by name, with their columns. */
export const listLiveMergedTables = (
  sourceId: string,
  tx?: Client
): Promise<TableWithColumns[]> =>
  clientOf(tx).sourceTable.findMany({
    where: {
      sourceId,
      missingSince: null,
      origin: { path: ["kind"], equals: "merged" },
    },
    include: { columns: true },
    orderBy: { name: "asc" },
  });

/** The name and origin of the source's live merged tables, by name. */
export const listLiveMergedOrigins = (
  sourceId: string,
  tx?: Client
): Promise<Pick<SourceTable, "name" | "origin">[]> =>
  clientOf(tx).sourceTable.findMany({
    where: {
      sourceId,
      missingSince: null,
      origin: { path: ["kind"], equals: "merged" },
    },
    select: { name: true, origin: true },
    orderBy: { name: "asc" },
  });

export const createTable = (
  data: Prisma.SourceTableUncheckedCreateInput,
  tx?: Client
): Promise<SourceTable> => clientOf(tx).sourceTable.create({ data });

export const updateTable = (
  id: string,
  data: Prisma.SourceTableUncheckedUpdateInput,
  tx?: Client
): Promise<SourceTable> =>
  clientOf(tx).sourceTable.update({ where: { id }, data });

/** Gives the table's columns throwaway names, so they can all move to their places at once. */
export const parkColumnNames = async (
  tableId: string,
  tx?: Client
): Promise<void> => {
  await clientOf(tx).$executeRaw`
        UPDATE "sources"."source_columns" SET "name" = '~' || "id"::text
        WHERE "table_id" = ${tableId}::uuid`;
};

// ---- columns ---------------------------------------------------------------

/** The table's columns by position. */
export const listColumns = (
  tableId: string,
  tx?: Client
): Promise<SourceColumn[]> =>
  clientOf(tx).sourceColumn.findMany({
    where: { tableId },
    orderBy: { position: "asc" },
  });

/** The table's columns that are not missing, by position. */
export const listLiveColumns = (
  tableId: string,
  tx?: Client
): Promise<SourceColumn[]> =>
  clientOf(tx).sourceColumn.findMany({
    where: { tableId, missingSince: null },
    orderBy: { position: "asc" },
  });

/** A column of the table that is not missing, or null. */
export const findLiveColumn = (
  tableId: string,
  columnId: string,
  tx?: Client
): Promise<SourceColumn | null> =>
  clientOf(tx).sourceColumn.findFirst({
    where: { id: columnId, tableId, missingSince: null },
  });

export const createColumn = (
  data: Prisma.SourceColumnUncheckedCreateInput,
  tx?: Client
): Promise<SourceColumn> => clientOf(tx).sourceColumn.create({ data });

export const updateColumn = (
  id: string,
  data: Prisma.SourceColumnUncheckedUpdateInput,
  tx?: Client
): Promise<SourceColumn> =>
  clientOf(tx).sourceColumn.update({ where: { id }, data });

/** Marks the columns of `ids` missing. */
export const markColumnsMissing = async (
  ids: string[],
  now: Date,
  tx?: Client
): Promise<void> => {
  await clientOf(tx).sourceColumn.updateMany({
    where: { id: { in: ids } },
    data: { missingSince: now },
  });
};

/** Marks the table's live columns missing. */
export const markTableColumnsMissing = async (
  tableId: string,
  now: Date,
  tx?: Client
): Promise<void> => {
  await clientOf(tx).sourceColumn.updateMany({
    where: { tableId, missingSince: null },
    data: { missingSince: now },
  });
};

// ---- owner grants ----------------------------------------------------------

/**
 * Gives `ownerId` the owner grant of the table: their row becomes
 * `allColumns`, without row access of its own, and flagged, or is created so.
 * Returns the grant's id when it had row access of its own (`all` or a rule)
 * that this reset, else null; the row is locked first, so what it says is
 * what was reset.
 */
export const giveOwnerGrant = async (
  tableId: string,
  ownerId: string,
  actorId: string,
  tx: Client
): Promise<string | null> => {
  // The owner of a managed table can always write it.
  const [{ managed }] = await tx.$queryRaw<Array<{ managed: boolean }>>`
    SELECT COALESCE("origin"->>'kind' = 'managed', false) AS "managed"
    FROM "sources"."source_tables" WHERE "id" = ${tableId}::uuid`;
  const canWrite = managed;
  const [before] = await tx.$queryRaw<
    Array<{ id: string; row_access: string }>
  >`
    SELECT "id", "row_access"::text AS "row_access" FROM "grants"."grants"
    WHERE "principal_type" = 'user' AND "principal_id" = ${ownerId}::uuid
      AND "table_id" = ${tableId}::uuid
    FOR UPDATE`;
  const grant = await tx.grant.upsert({
    where: {
      principalType_principalId_tableId: {
        principalType: "user",
        principalId: ownerId,
        tableId,
      },
    },
    create: {
      principalType: "user",
      principalId: ownerId,
      tableId,
      allColumns: true,
      ownerGrant: true,
      canWrite,
      createdBy: actorId,
      updatedBy: actorId,
    },
    update: {
      allColumns: true,
      ownerGrant: true,
      canWrite,
      rowAccess: "unlimited_default",
      rowRule: PrismaRuntime.DbNull,
      rowRuleDescription: null,
      identityKeyIds: [],
      updatedBy: actorId,
    },
  });
  await tx.grantColumn.deleteMany({ where: { grantId: grant.id } });
  return before && before.row_access !== "unlimited_default" ? before.id : null;
};

/**
 * Clears the owner-grant flag of every grant on the source's tables (with
 * `tableIds`, on those tables only), and with it the write access only an
 * owner grant gave: what stays is an ordinary read grant.
 */
export const clearOwnerGrantFlags = async (
  where: { sourceId: string } | { tableIds: string[] },
  updatedBy: string,
  tx?: Client
): Promise<void> => {
  await clientOf(tx).grant.updateMany({
    where: {
      ...("sourceId" in where
        ? { table: { sourceId: where.sourceId } }
        : { tableId: { in: where.tableIds } }),
      ownerGrant: true,
    },
    data: { ownerGrant: false, canWrite: false, updatedBy },
  });
};

/** The ids of `userId`'s own grants on the tables. */
export const listUserGrantIds = async (
  tableIds: string[],
  userId: string,
  tx?: Client
): Promise<string[]> =>
  (
    await clientOf(tx).grant.findMany({
      where: {
        tableId: { in: tableIds },
        principalType: "user",
        principalId: userId,
      },
      select: { id: true },
    })
  ).map((g) => g.id);

export const deleteGrants = async (
  ids: string[],
  tx?: Client
): Promise<void> => {
  await clientOf(tx).grant.deleteMany({ where: { id: { in: ids } } });
};

/**
 * The principals (`type:id`) holding a grant on a table of an upload source
 * `userId` owns.
 */
export const listGrantPrincipalsOfOwner = async (
  userId: string
): Promise<Set<string>> => {
  const grants = await prisma.grant.findMany({
    where: { table: { source: { type: "upload", ownerId: userId } } },
    select: { principalType: true, principalId: true },
    distinct: ["principalType", "principalId"],
  });
  return new Set(grants.map((g) => `${g.principalType}:${g.principalId}`));
};

// ---- measures and metrics --------------------------------------------------

export const listMeasures = (
  sourceId: string,
  tx?: Client
): Promise<Measure[]> => clientOf(tx).measure.findMany({ where: { sourceId } });

export const listMetrics = (sourceId: string, tx?: Client): Promise<Metric[]> =>
  clientOf(tx).metric.findMany({ where: { sourceId } });

/** Deletes the source's measures, metrics and measure editors; returns how many measures and metrics. */
export const deleteMeasuresOfSource = async (
  sourceId: string,
  tx?: Client
): Promise<{ measures: number; metrics: number }> => {
  const c = clientOf(tx);
  const measures = await c.measure.deleteMany({ where: { sourceId } });
  const metrics = await c.metric.deleteMany({ where: { sourceId } });
  await c.measureEditor.deleteMany({ where: { sourceId } });
  return { measures: measures.count, metrics: metrics.count };
};

export const deleteMeasures = async (
  ids: string[],
  tx?: Client
): Promise<void> => {
  await clientOf(tx).measure.deleteMany({ where: { id: { in: ids } } });
};

export const deleteMetrics = async (
  ids: string[],
  tx?: Client
): Promise<void> => {
  await clientOf(tx).metric.deleteMany({ where: { id: { in: ids } } });
};
