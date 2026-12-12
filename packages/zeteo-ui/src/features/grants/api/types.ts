// Field for field the OpenAPI `CreateGrantRequest` and `ReplaceGrantRequest` schemas.

import type { PrincipalType } from "@/components/principals";
import type { RowRule } from "@/types/grants";

export type { Grant, GrantColumn, RowAccess, RowRule } from "@/types/grants";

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

export type ReplaceGrant = ReplaceColumns &
  ReplaceRows & {
    /** A managed table's write grant; sent with every replace that keeps it. */
    canWrite?: boolean;
  };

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
