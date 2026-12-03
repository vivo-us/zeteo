// Field for field zeteo's staging preview (`POST /v1/uploads`) and the bodies
// of an upload source's routes under `/v1/sources`.

export type FileColumnType =
  "text" | "number" | "boolean" | "date" | "timestamp";

export const FILE_COLUMN_TYPES: FileColumnType[] = [
  "text",
  "number",
  "boolean",
  "date",
  "timestamp",
];

export interface PreviewColumn {
  index: number;
  name: string;
  originalName: string;
  type: FileColumnType;
  samples: string[];
}

export interface PreviewTable {
  /** `csv`, `sheet:<name>` or `table:<name>`. */
  key: string;
  name: string;
  kind: "csv" | "sheet" | "table";
  /** 0-based; null when the file has no header. */
  headerRow: number | null;
  rowCount: number;
  columns: PreviewColumn[];
  warnings: string[];
  /** A Google Sheet tab that is already a live table of the source being added to. */
  alreadyAdded?: { tableId: string; name: string };
}

export interface Staging {
  stagingId: string;
  expiresAt: string;
  tables: PreviewTable[];
}

/** `POST /v1/uploads/links`: a staging of a Google Sheet, with the spreadsheet it came from. */
export interface SheetStaging extends Staging {
  spreadsheet: { id: string; title: string };
}

export interface ColumnCorrection {
  index: number;
  name?: string;
  type?: FileColumnType;
}

export interface TableCorrection {
  key: string;
  name?: string;
  headerRow?: number | null;
  columns?: ColumnCorrection[];
}

export interface CreateUploadSource {
  type: "upload";
  stagingId: string;
  name: string;
  description?: string;
  slug?: string;
  tables: TableCorrection[];
  /** A Google Sheet staging: minutes between syncs, 15 to 1440 (zeteo's default is 60). */
  syncIntervalMinutes?: number;
}

export interface UpdateColumn {
  type?: FileColumnType;
  name?: string;
  description?: string | null;
}
