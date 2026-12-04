// Field for field the OpenAPI `Source`, `CreateSourceRequest`,
// `UpdateSourceRequest`, `TestSourceResponse` and `RefreshSummary` schemas.

export type SourceType = "postgres" | "azure-sql" | "upload";

/** The types a person registers a database source with; an upload source is made from files and Google Sheets. */
export type DatabaseType = Exclude<SourceType, "upload">;

export interface PostgresSettings {
  host: string;
  port?: number;
  database: string;
  user: string;
  password: string;
  tls?: "verify" | "require" | "off";
  ca?: string;
}

export interface AzureSqlSettings {
  host: string;
  port?: number;
  database: string;
  user: string;
  password: string;
  tls?: "verify" | "trust-server-certificate";
  applicationIntent?: "read-write" | "read-only";
}

export type SourceSettings = PostgresSettings | AzureSqlSettings;

/** A source that has Google Sheets tables: its sync state; only its owner and `zeteo.sources.read` see it. */
export interface SyncInfo {
  intervalMinutes: number;
  lastAttemptAt: string | null;
  /** The Sheets tables whose last sync failed. */
  failing: { tableId: string; name: string; code: string; message: string }[];
  stale: boolean;
}

export interface Source {
  id: string;
  slug: string;
  name: string;
  /** What the source holds, up to 500 characters; "" when unset. */
  description: string;
  type: SourceType;
  /** Redacted (no `password`, no `ca`); null when the stored settings cannot be decrypted. */
  settings: Record<string, unknown> | null;
  schemas: string[];
  timeoutMs: number;
  rowCap: number;
  exportEnabled: boolean;
  exportRowCap: number;
  queryConcurrency: number;
  exportConcurrency: number;
  writableLoginAllowed: boolean;
  /** An upload source's owner; null for a database source. */
  ownerId: string | null;
  status: "active" | "unreachable";
  lastRefreshedAt: string | null;
  /**
   * A database source: the tables of its schemas on disk, measured at the
   * last refresh, null when it could not be read. An upload: its stored bytes.
   */
  sizeBytes: number | null;
  /** When a database source's size was measured; null for an upload. */
  sizeMeasuredAt: string | null;
  /** People and groups its tables are shared with, an upload owner's own grants not counted. */
  shareCount: number;
  createdAt: string;
  archivedAt: string | null;
  /** Present only when the source has Google Sheets tables. */
  sync?: SyncInfo;
}

interface SourceLimits {
  timeoutMs?: number;
  rowCap?: number;
  exportEnabled?: boolean;
  exportRowCap?: number;
  queryConcurrency?: number;
  exportConcurrency?: number;
}

export interface CreateSource extends SourceLimits {
  slug: string;
  name: string;
  description?: string;
  type: SourceType;
  settings: SourceSettings;
  schemas: string[];
  allowWritableLogin?: boolean;
}

/** An upload's owner may send only `name` and `description`; a sources admin the limits too. */
export interface UpdateSource extends SourceLimits {
  name?: string;
  description?: string;
  settings?: SourceSettings;
  schemas?: string[];
  /** Accepted only together with `settings`. */
  allowWritableLogin?: boolean;
  /** A source with Google Sheets tables: minutes between syncs, 15 to 1440. */
  syncIntervalMinutes?: number;
}

export interface LoginFinding {
  code: string;
  detail: string;
}

export interface TestResult {
  ok: true;
  findings: LoginFinding[];
  truncated?: true;
  /** An Azure SQL source only: whether the session reached a read-only replica. */
  updateability?: "READ_ONLY" | "READ_WRITE";
}

/** What a refresh answers for a source with Google Sheets tables: what it synced, and which tables failed. */
export interface SyncSummary {
  syncedAt: string;
  tables: {
    id: string;
    name: string;
    rowCount: number;
    missing: boolean;
    error: { code: string; message: string } | null;
  }[];
}

export interface RefreshSummary {
  tables: { added: number; missing: number; restored: number };
  columns: {
    added: number;
    changed: number;
    missing: number;
    restored: number;
  };
  relations: { added: number; missing: number; restored: number };
}
