// Field for field the OpenAPI `Grant`, `CreateGrantRequest` and
// `ReplaceGrantRequest` schemas.

import type { PrincipalStatus, PrincipalType } from "@/components/principals";

export interface GrantColumn {
  id: string;
  name: string;
  missing: boolean;
}

export type RowAccess = "unlimited_default" | "all" | "rule";

/** A row rule as the API takes and gives it: a filter keyed by column name. */
export type RowRule = unknown;

export interface Grant {
  id: string;
  principalType: PrincipalType;
  principalId: string;
  principalStatus: PrincipalStatus;
  source: { id: string; slug: string };
  table: { id: string; schemaName: string; name: string; missing: boolean };
  allColumns: boolean;
  /** An upload source owner's own grant: it cannot be removed or narrowed (only moved by a transfer). */
  ownerGrant?: boolean;
  /** Empty when `allColumns` is true. */
  columns: GrantColumn[];
  rowAccess: RowAccess;
  /** Present when `rowAccess` is "rule", with column names. */
  rowRule?: RowRule;
  rowRuleDescription?: string | null;
  /** What no longer holds of the rule (a column the table lost, an identity key removed). */
  rowRuleProblems: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type ReplaceColumns =
  { allColumns: true } | { allColumns: false; columnIds: string[] };

/** What a grant limits of a table's rows; a replace sends both columns and rows. */
export type ReplaceRows =
  | { rowAccess: "unlimited_default" | "all" }
  | {
      rowAccess: "rule";
      rowRule: RowRule;
      rowRuleDescription?: string;
    };

export type ReplaceGrant = ReplaceColumns & ReplaceRows;

export type CreateGrant = ReplaceGrant & {
  principalType: PrincipalType;
  principalId: string;
  tableId: string;
};

export interface GrantFilters {
  sourceId?: string;
  tableId?: string;
  principalType?: PrincipalType;
  principalId?: string;
}

export const MAX_GRANT_COLUMNS = 500;
