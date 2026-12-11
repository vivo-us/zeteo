import { ruleProblems, toApiRule, type RuleNames } from "../row-rules/store.js";
import type { PrincipalStatus } from "../grants/principals.js";
import type { GrantDetail } from "../utils/db/grants.js";
import type { RuleFilter } from "../row-rules/types.js";

/** `names`: the names of the columns and identity keys the row's rule uses (`ruleNamesFor`). */
export const grantView = (
  row: GrantDetail,
  principalStatus: PrincipalStatus,
  names: RuleNames
) => ({
  id: row.id,
  principalType: row.principalType,
  principalId: row.principalId,
  principalStatus,
  source: { id: row.table.source.id, slug: row.table.source.slug },
  table: {
    id: row.table.id,
    schemaName: row.table.schemaName,
    name: row.table.name,
    missing: row.table.missingSince !== null,
  },
  allColumns: row.allColumns,
  /** May write the table's rows (a managed table's; every column). */
  canWrite: row.canWrite,
  /** The upload source owner's own grant: not removed or narrowed while set. */
  ownerGrant: row.ownerGrant,
  columns: row.columns.map(({ column }) => ({
    id: column.id,
    name: column.name,
    missing: column.missingSince !== null,
  })),
  /** `unlimited_default`, `all` or `rule`. */
  rowAccess: row.rowAccess,
  /** The rule by column and identity key names; null unless `rule`. */
  rowRule:
    row.rowRule === null
      ? null
      : toApiRule(row.rowRule as RuleFilter, names.columns, names.keys),
  rowRuleDescription: row.rowRuleDescription,
  /** What keeps the rule from applying, for an admin: `column_missing:<name>` and the like. */
  rowRuleProblems:
    row.rowRule === null
      ? []
      : ruleProblems(row.rowRule as RuleFilter, names.columns, names.keys),
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
  updatedBy: row.updatedBy,
  updatedAt: row.updatedAt.toISOString(),
});

export type GrantView = ReturnType<typeof grantView>;
