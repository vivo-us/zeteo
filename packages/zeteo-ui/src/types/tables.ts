// Field for field the OpenAPI `Table`, `Column`, `TableDetail` and
// `PatchTableRequest` schemas.
import type { Relation } from "./relations";

export type TableOrigin =
  | {
      kind: "file";
      filename: string;
      /** An xlsx file's worksheet or named table; absent for a CSV and for older tables. */
      tabTitle?: string;
    }
  | {
      kind: "google-sheets";
      spreadsheetId: string;
      spreadsheetTitle: string;
      url: string;
      tabId: number | string;
      /** Absent only for a table added before tab titles were kept. */
      tabTitle?: string;
    }
  | { kind: "merged"; members: number }
  | { kind: "managed"; primaryKeyColumnId: string; keyStrategy: KeyStrategy };

export type ManagedType =
  "text" | "number" | "boolean" | "date" | "timestamp" | "uuid";

export type KeyStrategy = "identity" | "uuid" | "supplied";

export type ColumnDefault =
  { value: string | number | boolean } | { now: true } | { uuid: true };

/** A managed table's key column and how a new row gets its key. */
export interface ManagedTable {
  primaryKeyColumnId: string;
  keyStrategy: KeyStrategy;
}

/** A managed column's definition (the system columns have one too). */
export interface ManagedColumn {
  type: ManagedType;
  unique: boolean;
  default: ColumnDefault | null;
  enumValues: string[] | null;
}

export interface Table {
  id: string;
  sourceId: string;
  schemaName: string;
  name: string;
  kind: "table" | "view";
  description: string | null;
  lastSeenAt: string;
  missingSince: string | null;
  /** An upload's rows loaded; null for a database source. */
  rowCount: number | null;
  /** When an upload's table was last loaded; null for a database source. */
  lastLoadedAt: string | null;
  /** Where an upload's table came from; a merged table says how many members. */
  origin?: TableOrigin | null;
  /** A Google Sheets table's last failed sync; only its owner and `zeteo.sources.read` see it. */
  syncError?: { code: string; message: string } | null;
  /** Present and set on a managed table (rows written through the API). */
  managed?: ManagedTable | null;
}

export interface Column {
  id: string;
  name: string;
  type: string;
  nativeType: string;
  nullable: boolean;
  position: number;
  isPrimaryKey: boolean;
  description: string | null;
  missingSince: string | null;
  /** An upload's column: the header text in the file; null for a database source. */
  originalName: string | null;
  /** Present and set on a managed table's column. */
  managed?: ManagedColumn | null;
}

/** A merged table's definition and state, on the detail of a merged table only. */
export interface MergedDetail {
  labelColumn: string;
  members: {
    tableId: string;
    name: string;
    label: string;
    missing: boolean;
  }[];
  columns: {
    id: string;
    name: string;
    /** The member column name it maps from. */
    fromName: string;
    type: string;
    members: string[];
    missing: boolean;
  }[];
  /** Columns the members have that the merged table does not carry. */
  available: { name: string; type: string; members: string[] }[];
  /** A member whose column cannot fill the merged column (it gives NULL). */
  warnings: { columnId: string; tableId: string }[];
}

export interface TableDetail extends Table {
  columns: Column[];
  relations: Relation[];
  /** Present when the table is merged. */
  merged?: MergedDetail | null;
}

export interface PatchTable {
  /** A managed table's new name. */
  name?: string;
  /** A managed table's new key column (or `id`). */
  primaryKey?: string;
  description?: string | null;
  columns?: { name: string; description: string | null }[];
}
