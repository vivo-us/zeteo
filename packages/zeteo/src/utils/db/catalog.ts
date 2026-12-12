import { prisma, type Prisma } from "./prisma.js";
import type { ListWindow } from "../cursor.js";
import type {
  Relation,
  SourceColumn,
  SourceTable,
} from "../../../prisma/generated/client/index.js";

/** The table, only when it belongs to `sourceId`. */
export const findTable = (
  sourceId: string,
  tableId: string,
  tx?: Prisma.TransactionClient
): Promise<SourceTable | null> =>
  (tx ?? prisma).sourceTable.findFirst({ where: { id: tableId, sourceId } });

/** The tables a list window reads (one past the page), and the count of those the filters match. */
export const listTablesPage = async (
  window: ListWindow,
  count = false
): Promise<{ rows: SourceTable[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    prisma.sourceTable.findMany({
      where: window.where,
      orderBy: window.orderBy,
      take: window.take,
    }),
    count ? prisma.sourceTable.count({ where: window.countWhere }) : undefined,
  ]);
  return { rows, total };
};

export const listColumns = (
  tableId: string,
  tx?: Prisma.TransactionClient
): Promise<SourceColumn[]> =>
  (tx ?? prisma).sourceColumn.findMany({
    where: { tableId },
    orderBy: { position: "asc" },
  });

/** The relations that start at `tableId`, by name. */
export const listRelationsFrom = (
  tableId: string,
  tx?: Prisma.TransactionClient
): Promise<Relation[]> =>
  (tx ?? prisma).relation.findMany({
    where: { fromTableId: tableId },
    orderBy: { name: "asc" },
  });

/** The live relations that point at `tableId`, by name. */
export const listRelationsTo = (
  tableId: string,
  tx?: Prisma.TransactionClient
): Promise<Relation[]> =>
  (tx ?? prisma).relation.findMany({
    where: { toTableId: tableId, missingSince: null },
    orderBy: { name: "asc" },
  });

/** The relations a list window reads (one past the page), and the count of those the filters match. */
export const listRelationsPage = async (
  window: ListWindow,
  count = false
): Promise<{ rows: Relation[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    prisma.relation.findMany({
      where: window.where,
      orderBy: window.orderBy,
      take: window.take,
    }),
    count ? prisma.relation.count({ where: window.countWhere }) : undefined,
  ]);
  return { rows, total };
};

/** Every table, column and relation of a source, missing ones included, in bulk. */
export const loadSourceCatalog = async (
  sourceId: string
): Promise<{
  tables: SourceTable[];
  columns: SourceColumn[];
  relations: Relation[];
}> => {
  const [tables, columns, relations] = await Promise.all([
    prisma.sourceTable.findMany({
      where: { sourceId },
      orderBy: [{ schemaName: "asc" }, { name: "asc" }],
    }),
    prisma.sourceColumn.findMany({
      where: { table: { sourceId } },
      orderBy: [{ tableId: "asc" }, { position: "asc" }],
    }),
    prisma.relation.findMany({ where: { sourceId }, orderBy: { name: "asc" } }),
  ]);
  return { tables, columns, relations };
};

/** Takes the transaction-scoped lock every write to a source's catalogue (refresh, declaring and removing a relation) holds. */
export const lockSource = async (
  tx: Prisma.TransactionClient,
  sourceId: string
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`zeteo:refresh:${sourceId}`}, 0))`;
};

/** The ids of those among `tableIds` that are tables of the source. */
export const tableIdsOfSource = async (
  sourceId: string,
  tableIds: string[],
  tx: Prisma.TransactionClient
): Promise<string[]> =>
  (
    await tx.sourceTable.findMany({
      where: { sourceId, id: { in: tableIds } },
      select: { id: true },
    })
  ).map((t) => t.id);

/** The id and name of the table's columns called one of `names`. */
export const columnIdsByName = (
  tableId: string,
  names: string[],
  tx: Prisma.TransactionClient
): Promise<{ id: string; name: string }[]> =>
  tx.sourceColumn.findMany({
    where: { tableId, name: { in: names } },
    select: { id: true, name: true },
  });

export const setColumnDescription = async (
  id: string,
  description: string | null,
  updatedBy: string,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.sourceColumn.update({
    where: { id },
    data: { description, updatedBy },
  });
};

export const setTableDescription = (
  id: string,
  description: string | null,
  updatedBy: string,
  tx: Prisma.TransactionClient
): Promise<SourceTable> =>
  tx.sourceTable.update({ where: { id }, data: { description, updatedBy } });

/** A relation of the source, by id. */
export const findRelation = (
  sourceId: string,
  id: string,
  tx: Prisma.TransactionClient
): Promise<Relation | null> =>
  tx.relation.findFirst({ where: { id, sourceId } });

/** A relation by id alone. */
export const findRelationById = (
  id: string,
  tx: Prisma.TransactionClient
): Promise<Relation | null> => tx.relation.findUnique({ where: { id } });

/** Whether a relation called `name` starts at the table, other than `exceptId`. */
export const relationNameTaken = async (
  fromTableId: string,
  name: string,
  tx: Prisma.TransactionClient,
  exceptId?: string
): Promise<boolean> =>
  (await tx.relation.findFirst({
    where: {
      fromTableId,
      name,
      ...(exceptId !== undefined && { id: { not: exceptId } }),
    },
    select: { id: true },
  })) !== null;

export const createRelation = (
  data: Prisma.RelationUncheckedCreateInput,
  tx: Prisma.TransactionClient
): Promise<Relation> => tx.relation.create({ data });

/** Deletes the relation if it is declared; resolves how many rows went. */
export const deleteDeclaredRelation = async (
  id: string,
  tx: Prisma.TransactionClient
): Promise<number> => {
  const { count } = await tx.relation.deleteMany({
    where: { id, origin: "declared" },
  });
  return count;
};

export const updateRelation = (
  id: string,
  data: Prisma.RelationUncheckedUpdateInput,
  tx: Prisma.TransactionClient
): Promise<Relation> => tx.relation.update({ where: { id }, data });

// The refresh's writes: a snapshot of the source's schema applied to the
// catalogue's tables, columns and relations, in chunks, inside one transaction.

/** Every table of the source, missing ones included. */
export const listTablesOfSource = (
  sourceId: string,
  tx: Prisma.TransactionClient
): Promise<SourceTable[]> => tx.sourceTable.findMany({ where: { sourceId } });

export const setTableKind = async (
  id: string,
  kind: SourceTable["kind"],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.sourceTable.update({ where: { id }, data: { kind } });
};

export const createTables = async (
  rows: Prisma.SourceTableCreateManyInput[],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.sourceTable.createMany({ data: rows });
};

/** Marks tables as seen at `at` and no longer missing. */
export const markTablesSeen = async (
  ids: string[],
  at: Date,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.sourceTable.updateMany({
    where: { id: { in: ids } },
    data: { lastSeenAt: at, missingSince: null },
  });
};

export const markTablesMissing = async (
  ids: string[],
  at: Date,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.sourceTable.updateMany({
    where: { id: { in: ids } },
    data: { missingSince: at },
  });
};

/** Sets each table's estimated rows (`rows` is a decimal string, null for none) where it differs. */
export const setRowCounts = async (
  rows: { id: string; rows: string | null }[],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.$executeRaw`
    UPDATE "sources"."source_tables" AS t
       SET "row_count" = v."row_count"::int8
      FROM unnest(
             ${rows.map((r) => r.id)}::uuid[],
             ${rows.map((r) => r.rows)}::text[]
           ) AS v("id", "row_count")
     WHERE t."id" = v."id"
       AND t."row_count" IS DISTINCT FROM v."row_count"::int8`;
};

/** Every column of the source's tables, missing ones included. */
export const listColumnsOfSource = (
  sourceId: string,
  tx: Prisma.TransactionClient
): Promise<SourceColumn[]> =>
  tx.sourceColumn.findMany({ where: { table: { sourceId } } });

export const createColumns = async (
  rows: Prisma.SourceColumnCreateManyInput[],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.sourceColumn.createMany({ data: rows });
};

/** Sets what the snapshot says of each column and clears `missing_since`. */
export const updateColumnsFromSnapshot = async (
  rows: {
    id: string;
    type: string;
    nativeType: string;
    nullable: boolean;
    position: number;
    isPrimaryKey: boolean;
  }[],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.$executeRaw`
    UPDATE "sources"."source_columns" AS c
       SET "type" = v."type"::"sources"."column_type",
           "native_type" = v."native_type",
           "nullable" = v."nullable",
           "position" = v."position",
           "is_primary_key" = v."is_primary_key",
           "missing_since" = NULL
      FROM unnest(
             ${rows.map((r) => r.id)}::uuid[],
             ${rows.map((r) => r.type)}::text[],
             ${rows.map((r) => r.nativeType)}::text[],
             ${rows.map((r) => r.nullable)}::boolean[],
             ${rows.map((r) => r.position)}::int[],
             ${rows.map((r) => r.isPrimaryKey)}::boolean[]
           ) AS v("id", "type", "native_type", "nullable", "position", "is_primary_key")
     WHERE c."id" = v."id"`;
};

export const markColumnsMissing = async (
  ids: string[],
  at: Date,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.sourceColumn.updateMany({
    where: { id: { in: ids } },
    data: { missingSince: at },
  });
};

/** Every relation of the source, missing ones included. */
export const listRelationsOfSource = (
  sourceId: string,
  tx: Prisma.TransactionClient
): Promise<Relation[]> => tx.relation.findMany({ where: { sourceId } });

/** Gives the relations names no relation can have (they hold a character the name rules refuse), so names can swap. */
export const parkRelationNames = async (
  ids: string[],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.$executeRaw`
    UPDATE "sources"."relations" AS r
       SET "name" = '~' || r."id"::text
     WHERE r."id" = ANY(${ids}::uuid[])`;
};

export const createRelations = async (
  rows: Prisma.RelationCreateManyInput[],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.relation.createMany({ data: rows });
};

export const markRelationsMissing = async (
  ids: string[],
  at: Date,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.relation.updateMany({
    where: { id: { in: ids } },
    data: { missingSince: at },
  });
};
