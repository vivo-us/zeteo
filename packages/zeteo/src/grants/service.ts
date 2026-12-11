import { Prisma as PrismaRuntime } from "../../prisma/generated/client/index.js";
import { GRANTS_WRITE, AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import type { PrincipalType } from "../../prisma/generated/client/index.js";
import { refuseIdentityRefs, toStoredRule } from "../row-rules/store.js";
import { mapUniqueViolation } from "../utils/prismaErrors.js";
import type { GrantDetail } from "../utils/db/grants.js";
import { assertOwnsInTx } from "../uploads/ownership.js";
import type { RuleFilter } from "../row-rules/types.js";
import { db, type Prisma } from "../utils/db/index.js";
import { isManagedTable } from "../uploads/origin.js";
import type { Caller } from "../middleware/auth.js";
import { audit } from "../utils/transaction.js";
import {
  TableNotWritableError,
  WriteGrantNeedsAllColumnsError,
} from "../managed/errors.js";
import {
  ConflictError,
  InvalidGrantError,
  NotFoundError,
  OwnerGrantLockedError,
  SourceArchivedError,
} from "../utils/errors.js";

/** What a grant lets its principal read of the table: every column, now and later, or a list. */
export type GrantColumns =
  { allColumns: true } | { allColumns: false; columnIds: string[] };

/**
 * What a grant lets its principal read of the table's rows: no limit of its
 * own (`unlimited_default`), every row (`all`), or the rows a rule matches.
 */
export type GrantRows =
  | { access: "unlimited_default" | "all" }
  | { access: "rule"; rule: RuleFilter; description?: string };

/** A grant's columns and rows: what a create sets and a replace replaces. */
export interface GrantAccess {
  columns: GrantColumns;
  rows: GrantRows;
  /** May write the table's rows: every column, and a managed table only. */
  canWrite: boolean;
}

export interface CreateGrantInput extends GrantAccess {
  principalType: PrincipalType;
  principalId: string;
  tableId: string;
}

/**
 * Who changes grants: `actorId`, and `owner` when they act as the owner of
 * the table's upload source rather than as a holder of `zeteo.grants.write`
 * (checked again in the transaction, against a transfer meanwhile).
 */
export interface GrantActor {
  actorId: string;
  owner?: Caller;
}

const checkOwner = async (
  tx: Prisma.TransactionClient,
  actor: GrantActor,
  sourceId: string
) => {
  if (actor.owner) {
    await assertOwnsInTx(tx, actor.owner, sourceId, GRANTS_WRITE);
  }
};

/**
 * Locks the grant's row (`FOR UPDATE`) for a change; the 404 when there is
 * none. An owner's source is locked and checked first (`checkOwner`), in the
 * order a transfer takes them: the source, then its grants. A grant's table,
 * and so its source, never changes, so it is read before either lock.
 */
const lockGrant = async (
  tx: Prisma.TransactionClient,
  id: string,
  actor: GrantActor
): Promise<void> => {
  if (actor.owner) {
    const sourceId = await db.grants.findSourceIdOf(id, tx);
    if (sourceId === null) throw new NotFoundError("Grant not found");
    await checkOwner(tx, actor, sourceId);
  }
  if (!(await db.grants.lock(id, tx))) {
    throw new NotFoundError("Grant not found");
  }
};

const grantExists = () =>
  new ConflictError(
    "This principal already has a grant on the table; replace it instead",
    "grant_exists"
  );

/** The audit metadata of a grant as it stands (or stood, for a removal); the rule in its stored form. */
const auditMetadata = (grant: {
  principalType: PrincipalType;
  principalId: string;
  tableId: string;
  allColumns: boolean;
  canWrite: boolean;
  sourceId: string;
  columnIds: string[];
  rowAccess: string;
  rowRule: Prisma.JsonValue;
  rowRuleDescription: string | null;
}) => ({
  sourceId: grant.sourceId,
  tableId: grant.tableId,
  principalType: grant.principalType,
  principalId: grant.principalId,
  allColumns: grant.allColumns,
  canWrite: grant.canWrite,
  columnIds: grant.columnIds,
  rowAccess: grant.rowAccess,
  rowRule: grant.rowRule,
  rowRuleDescription: grant.rowRuleDescription,
});

/**
 * The grant's row columns for `rows`: the rule checked against the table and
 * stored by id (its identity keys locked, see `toStoredRule`), or cleared.
 */
const rowData = async (
  tx: Prisma.TransactionClient,
  tableId: string,
  rows: GrantRows,
  actor: { owner?: Caller }
) => {
  if (rows.access !== "rule") {
    return {
      rowAccess: rows.access,
      rowRule: PrismaRuntime.DbNull,
      rowRuleDescription: null,
      identityKeyIds: [],
    };
  }
  // An owner's rule may not name identity values: it could limit the owner
  // themselves to the rows matching their own and their reports' values,
  // telling them values only `zeteo.grants.read` may see.
  if (actor.owner) refuseIdentityRefs(rows.rule);
  const { stored, identityKeyIds } = await toStoredRule(tx, tableId, rows.rule);
  return {
    rowAccess: rows.access,
    rowRule: stored as Prisma.InputJsonValue,
    rowRuleDescription: rows.description ?? null,
    identityKeyIds,
  };
};

/**
 * An owner grant shows every column, does not limit rows and keeps the
 * write it has on a managed table (`owner_grant_locked`).
 */
const checkOwnerGrant = (
  grant: { ownerGrant: boolean; canWrite: boolean },
  access: GrantAccess
) => {
  if (
    grant.ownerGrant &&
    (!access.columns.allColumns ||
      access.rows.access !== "unlimited_default" ||
      (grant.canWrite && !access.canWrite))
  ) {
    throw new OwnerGrantLockedError();
  }
};

/** A write grant covers every column and a managed table only (both 422). */
const checkWrite = (table: { origin: unknown }, access: GrantAccess) => {
  if (!access.canWrite) return;
  if (!access.columns.allColumns) throw new WriteGrantNeedsAllColumnsError();
  if (!isManagedTable(table)) throw new TableNotWritableError(422);
};

/** The ids of `columns` when it is a list of columns that all belong to `tableId`. */
const checkedColumnIds = async (
  tx: Prisma.TransactionClient,
  tableId: string,
  columns: GrantColumns
): Promise<string[]> => {
  if (columns.allColumns) return [];
  const found = await db.grants.countColumnsOfTable(
    tableId,
    columns.columnIds,
    tx
  );
  if (found !== columns.columnIds.length) {
    throw new InvalidGrantError(
      "columnIds names a column that is not a column of the table"
    );
  }
  return columns.columnIds;
};

const detailOrThrow = (
  tx: Prisma.TransactionClient,
  id: string
): Promise<GrantDetail> => db.grants.findDetailByIdOrThrow(id, tx);

export const createGrant = async (
  tx: Prisma.TransactionClient,
  input: CreateGrantInput,
  { actorId, ...actor }: GrantActor
): Promise<GrantDetail> => {
  const table = await db.grants.findTableWithSource(input.tableId, tx);
  if (!table) throw new NotFoundError("Table not found");
  await checkOwner(tx, { actorId, ...actor }, table.sourceId);
  if (table.source.archivedAt) throw new SourceArchivedError();
  checkWrite(table, input);
  const columnIds = await checkedColumnIds(tx, table.id, input.columns);
  const rows = await rowData(tx, table.id, input.rows, actor);

  const taken = await db.grants.findIdOfPrincipalOnTable(
    { type: input.principalType, id: input.principalId },
    table.id,
    tx
  );
  if (taken) throw grantExists();
  const created = await mapUniqueViolation(
    () =>
      db.grants.create(
        {
          principalType: input.principalType,
          principalId: input.principalId,
          tableId: table.id,
          allColumns: input.columns.allColumns,
          canWrite: input.canWrite,
          ...rows,
          createdBy: actorId,
          updatedBy: actorId,
          columns: {
            create: columnIds.map((columnId) => ({ columnId })),
          },
        },
        tx
      ),
    grantExists().message,
    "grant_exists"
  );
  audit(tx, {
    action: AUDIT_EVENTS.grantCreated,
    resourceType: "grant",
    resourceId: created.id,
    actorId,
    metadata: auditMetadata({
      ...created,
      sourceId: table.sourceId,
      columnIds,
    }),
  });
  return detailOrThrow(tx, created.id);
};

/**
 * Replaces the grant's columns and rows, all of them: an owner grant may not
 * be narrowed nor given row access of its own (`owner_grant_locked`), whoever
 * asks.
 */
export const replaceGrant = async (
  tx: Prisma.TransactionClient,
  id: string,
  { columns, rows: wanted, canWrite }: GrantAccess,
  { actorId, ...actor }: GrantActor
): Promise<GrantDetail> => {
  // Concurrent replaces take turns: each deletes and recreates the columns.
  await lockGrant(tx, id, { actorId, ...actor });
  const grant = await db.grants.findWithSource(id, tx);
  if (!grant) throw new NotFoundError("Grant not found");
  if (grant.table.source.archivedAt) throw new SourceArchivedError();
  const access = { columns, rows: wanted, canWrite };
  checkOwnerGrant(grant, access);
  checkWrite(grant.table, access);
  const columnIds = await checkedColumnIds(tx, grant.tableId, columns);
  const rows = await rowData(tx, grant.tableId, wanted, actor);

  await db.grants.replaceColumns(id, columnIds, tx);
  const updated = await db.grants.update(
    id,
    { allColumns: columns.allColumns, canWrite, ...rows, updatedBy: actorId },
    tx
  );
  audit(tx, {
    action: AUDIT_EVENTS.grantUpdated,
    resourceType: "grant",
    resourceId: id,
    actorId,
    metadata: auditMetadata({
      ...updated,
      sourceId: grant.table.sourceId,
      columnIds,
    }),
  });
  return detailOrThrow(tx, id);
};

/** Removes the grant; an owner grant may not be removed (`owner_grant_locked`), whoever asks. */
export const removeGrant = async (
  tx: Prisma.TransactionClient,
  id: string,
  { actorId, ...actor }: GrantActor
): Promise<void> => {
  // Locked first, so a transfer flagging it meanwhile is seen here.
  await lockGrant(tx, id, { actorId, ...actor });
  const grant = await db.grants.findWithColumns(id, tx);
  if (!grant) throw new NotFoundError("Grant not found");
  if (grant.ownerGrant) throw new OwnerGrantLockedError();
  await db.grants.remove(id, tx);
  audit(tx, {
    action: AUDIT_EVENTS.grantRemoved,
    resourceType: "grant",
    resourceId: id,
    actorId,
    metadata: auditMetadata({
      ...grant,
      sourceId: grant.table.sourceId,
      columnIds: grant.columns.map((c) => c.columnId),
    }),
  });
};

export const getGrant = async (id: string): Promise<GrantDetail> => {
  const row = await db.grants.findDetailById(id);
  if (!row) throw new NotFoundError("Grant not found");
  return row;
};
