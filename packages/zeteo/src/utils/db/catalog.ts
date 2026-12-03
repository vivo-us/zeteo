import type { ListWindow } from "../cursor.js";
import { prisma } from "./prisma.js";
import type {
  Relation,
  SourceColumn,
  SourceTable,
} from "../../../prisma/generated/client/index.js";

/** The table, only when it belongs to `sourceId`. */
export const findTable = (
  sourceId: string,
  tableId: string
): Promise<SourceTable | null> =>
  prisma.sourceTable.findFirst({ where: { id: tableId, sourceId } });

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

export const listColumns = (tableId: string): Promise<SourceColumn[]> =>
  prisma.sourceColumn.findMany({
    where: { tableId },
    orderBy: { position: "asc" },
  });

/** The relations that start at `tableId`, by name. */
export const listRelationsFrom = (tableId: string): Promise<Relation[]> =>
  prisma.relation.findMany({
    where: { fromTableId: tableId },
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
