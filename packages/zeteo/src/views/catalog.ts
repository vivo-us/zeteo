import { parseManagedColumnMeta } from "../managed/schema.js";
import { originOf } from "../uploads/origin.js";
import { tableSyncError } from "./source.js";
import type {
  Relation,
  SourceColumn,
  SourceTable,
} from "../../prisma/generated/client/index.js";

/**
 * A table's origin as views give it, in the API's camelCase: a Sheets table's
 * as its spreadsheet and tab, a merged table's as its member count.
 */
export const originView = (row: { origin: unknown }) => {
  const origin = originOf(row);
  if (origin?.kind === "merged") {
    return {
      kind: "merged" as const,
      members: origin.definition.members.length,
    };
  }
  if (origin?.kind === "google-sheets") {
    return {
      kind: "google-sheets" as const,
      spreadsheetId: origin.spreadsheetId,
      spreadsheetTitle: origin.spreadsheetTitle,
      url: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(origin.spreadsheetId)}/edit#gid=${origin.sheetId}`,
      tabId: origin.sheetId,
      /** Absent only for a table added before tab titles were kept. */
      ...(origin.tabTitle !== undefined && { tabTitle: origin.tabTitle }),
    };
  }
  if (origin?.kind === "file") {
    return {
      kind: "file" as const,
      filename: origin.filename,
      /** An xlsx's worksheet or named table; absent for a CSV and for a table made before it was kept. */
      ...(origin.sheet !== undefined && { tabTitle: origin.sheet }),
    };
  }
  return origin;
};

const iso = (date: Date | null) => date?.toISOString() ?? null;

/** A managed table's key column and key strategy; null for any other table. */
const managedTableView = (row: SourceTable) => {
  const origin = originOf(row);
  return origin?.kind === "managed"
    ? {
        primaryKeyColumnId: origin.primaryKeyColumnId,
        keyStrategy: origin.keyStrategy,
      }
    : null;
};

export const tableView = (row: SourceTable) => ({
  id: row.id,
  sourceId: row.sourceId,
  schemaName: row.schemaName,
  name: row.name,
  kind: row.kind,
  description: row.description,
  lastSeenAt: row.lastSeenAt.toISOString(),
  missingSince: iso(row.missingSince),
  /**
   * An upload source's table: the rows loaded. A database source's: the
   * database's estimate at the last refresh, null when it gave none.
   */
  rowCount: row.rowCount === null ? null : Number(row.rowCount),
  /** An upload source's table: when it was last loaded; null for a database source's. */
  lastLoadedAt: iso(row.lastSyncedAt),
  /**
   * An upload source's table: where it comes from (a file, a Sheets tab, a
   * merge, given as its number of members); null for a database source's.
   */
  origin: originView(row),
  /**
   * A Google Sheets table's last failed sync; null when its last sync was good
   * or it has none. These views are its owner's and `zeteo.sources.read`'s only.
   */
  syncError: tableSyncError(row.lastSyncError),
  /** A managed table's key column and key strategy; null for any other table. */
  managed: managedTableView(row),
});

const managedColumnView = (row: SourceColumn) => {
  if (row.managed === null || row.managed === undefined) return null;
  const {
    type,
    unique,
    default: defaultValue,
    enumValues,
  } = parseManagedColumnMeta(row.managed);
  return { type, unique, default: defaultValue, enumValues };
};

export const columnView = (row: SourceColumn) => ({
  id: row.id,
  name: row.name,
  type: row.type,
  nativeType: row.nativeType,
  nullable: row.nullable,
  position: row.position,
  isPrimaryKey: row.isPrimaryKey,
  description: row.description,
  /** An upload source's column: the file's header text; null for a database source's. */
  originalName: row.originalName,
  missingSince: iso(row.missingSince),
  /** A managed column's definition; null for any other column. */
  managed: managedColumnView(row),
});

export const relationView = (row: Relation) => ({
  id: row.id,
  name: row.name,
  fromTableId: row.fromTableId,
  fromColumns: row.fromColumns,
  toTableId: row.toTableId,
  toColumns: row.toColumns,
  toMany: row.toMany,
  origin: row.origin,
  enforced: row.enforced,
  missingSince: iso(row.missingSince),
});

/** A table with its columns and the relations that start at it. */
export const tableDetailView = (
  table: SourceTable,
  columns: SourceColumn[],
  relations: Relation[]
) => ({
  ...tableView(table),
  columns: columns.map(columnView),
  relations: relations.map(relationView),
});
