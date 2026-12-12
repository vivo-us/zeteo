import type { GrantRow, RowRule } from "../row-rules/resolve.js";
import { DATA_WRITE } from "../definitions/tereoDeclaration.js";
import { resolveRowRules } from "../row-rules/resolve.js";
import { hasPermission } from "../utils/permissions.js";
import { groupIdsOf } from "../grants/principals.js";
import type { Caller } from "../middleware/auth.js";
import { db } from "../utils/db/index.js";

/**
 * What a caller may write of a table: `none`, or `write` with the rows the
 * write grants reach (`reach`) and those every grant reaches (`readReach`);
 * `undefined` is every row.
 */
export type WriteAccess =
  | { kind: "none" }
  | {
      kind: "write";
      reach: RowRule | undefined;
      readReach: RowRule | undefined;
    };

/** The grant columns `resolveRowRules` reads. */
interface GrantOfTable extends GrantRow {
  canWrite: boolean;
}

/**
 * The rows a table's grants reach, as `loadAccess` resolves them: `combineRowAccess`'s
 * formula over `grants`, with identity values (and `below`) looked up for the
 * user. Asks tereo when a rule needs it, so never inside a transaction.
 */
export const resolveReach = async (
  userId: string,
  tableId: string,
  grants: GrantRow[],
  isServiceAccount: boolean
): Promise<RowRule | undefined> => {
  if (!grants.some((g) => g.rowAccess === "rule")) return undefined;
  const rules = await resolveRowRules(userId, new Map([[tableId, grants]]), {
    isServiceAccount,
  });
  return rules.get(tableId);
};

/** The grants whose rows count for writing: those that can write. */
export const writeGrantsOf = <T extends { canWrite: boolean }>(
  grants: T[]
): T[] => grants.filter((g) => g.canWrite);

/**
 * The caller's write access to `tableId`: `none` unless they hold
 * `zeteo.data.write` and a grant with `canWrite` (their own or a counted
 * group's) reaches the table. Everything, groups and identity values
 * included, is resolved here, so call it before opening a transaction.
 */
export const loadWriteAccess = async (
  caller: Caller,
  tableId: string
): Promise<WriteAccess> => {
  if (!hasPermission(caller.permissions, DATA_WRITE)) return { kind: "none" };
  const groupIds = await groupIdsOf(caller);
  const grants: GrantOfTable[] = (
    await db.grants.listOnTableFor(tableId, caller.userId, groupIds)
  )
    .filter((g) => g.allColumns || g._count.columns > 0)
    .map((g) => ({
      id: g.id,
      rowAccess: g.rowAccess,
      rowRule: g.rowRule,
      rowRuleDescription: g.rowRuleDescription,
      canWrite: g.canWrite,
    }));
  const writing = writeGrantsOf(grants);
  if (writing.length === 0) return { kind: "none" };
  const [reach, readReach] = await Promise.all([
    resolveReach(caller.userId, tableId, writing, caller.isServiceAccount),
    resolveReach(caller.userId, tableId, grants, caller.isServiceAccount),
  ]);
  return { kind: "write", reach, readReach };
};
