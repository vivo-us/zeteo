export type UploadColumnType =
  "text" | "number" | "boolean" | "date" | "timestamp";

export interface StagedColumn {
  /** The column's 0-based position in the file. */
  index: number;
  name: string;
  originalName: string;
  type: UploadColumnType;
  /** Up to 10 values seen, as text. */
  samples: string[];
}

export interface StagedTable {
  /** Names the table within the staging: `csv`, `sheet:<name>` or `table:<name>`. */
  key: string;
  name: string;
  kind: "csv" | "sheet" | "table";
  /** The 0-based header row; null when the first row looks like data. */
  headerRow: number | null;
  /** Data rows, the header not counted. */
  rowCount: number;
  columns: StagedColumn[];
  warnings: string[];
}

export interface UploadResponse {
  stagingId: string;
  /** One hour after the upload. */
  expiresAt: string;
  tables: StagedTable[];
}

export interface ColumnCorrection {
  index: number;
  /** Lowercase letters, digits and `_`, starting with a letter; at most 63 bytes. */
  name?: string;
  type?: UploadColumnType;
}

export interface TableCorrection {
  /** A staged table's `key`. */
  key: string;
  name?: string;
  headerRow?: number | null;
  columns?: ColumnCorrection[];
}

/** An upload source, made from the caller's staging of a file or of a spreadsheet. */
export interface CreateUploadSourceRequest {
  type: "upload";
  stagingId: string;
  name: string;
  /** What the source holds, at most 500 characters; trimmed. */
  description?: string;
  /** Generated from the name when omitted. */
  slug?: string;
  /** 1 to 100 staged tables, with any corrections. */
  tables: TableCorrection[];
  /** 15 to 1440; used once the source has Google Sheets tables; the API's default is 60. */
  syncIntervalMinutes?: number;
}

export interface AddTablesRequest {
  stagingId: string;
  tables: TableCorrection[];
}

export interface ReuploadTableRequest {
  stagingId: string;
  key: string;
  headerRow?: number | null;
  columns?: ColumnCorrection[];
}

export interface UpdateUploadColumnRequest {
  /** At least one field. */
  type?: UploadColumnType;
  name?: string;
  description?: string | null;
}

export interface TransferSourceRequest {
  userId: string;
  /** The previous owner keeps an ordinary all-columns grant; the API's default is true. */
  keepAccess?: boolean;
}

/** A spreadsheet's tabs, staged like a file's. */
export interface SheetsUploadResponse extends UploadResponse {
  tables: (StagedTable & {
    /** With `sourceId`: the tab is already this table of that source. */
    alreadyAdded?: { tableId: string; name: string };
  })[];
  spreadsheet: { id: string; title: string };
}

/**
 * The spreadsheet to stage: its link or id; with `sourceId`, an upload
 * source the caller owns, whose new tables the tabs are to become.
 */
export type LinkRequest = { url: string; sourceId?: string };

/** Who Zeteo signs in to Google as; never the key. */
export interface GoogleConnection {
  provider: "google";
  /** The address to share a spreadsheet with, as a Viewer. */
  serviceAccountEmail: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PutGoogleConnectionRequest {
  /** The service account's JSON key, as the object or as the text of the downloaded file. */
  serviceAccountKey: Record<string, unknown> | string;
}
