export type ManagedType =
  "text" | "number" | "boolean" | "date" | "timestamp" | "uuid";

export type KeyStrategy = "identity" | "uuid" | "supplied";

export type ColumnDefault =
  { value: string | number | boolean } | { now: true } | { uuid: true };

export interface ManagedColumnDef {
  name: string;
  type: ManagedType;
  nullable: boolean;
  unique: boolean;
  default?: ColumnDefault;
  enum?: string[];
  description?: string;
}

export interface ManagedTableDef {
  name: string;
  description?: string;
  primaryKey?: string;
  keyStrategy?: KeyStrategy;
  columns: ManagedColumnDef[];
}

/** Stored in SourceColumn.managed. */
export interface ManagedColumnMeta {
  type: ManagedType;
  unique: boolean;
  default: ColumnDefault | null;
  enumValues: string[] | null;
  system: boolean;
}

export const SYSTEM_COLUMNS = [
  "id",
  "version",
  "created_at",
  "updated_at",
] as const;
