import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { mapUniqueViolation } from "../utils/prismaErrors.js";
import { db, type Prisma } from "../utils/db/index.js";
import { audit } from "../utils/transaction.js";
import type {
  PrincipalLimit,
  PrincipalType,
} from "../../prisma/generated/client/index.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../utils/errors.js";

export interface CreatePrincipalLimitInput {
  principalType: PrincipalType;
  principalId: string;
  /** At least one of the two is set. */
  queryConcurrency?: number;
  exportConcurrency?: number;
}

/** A change: a number sets the limit, null clears it, undefined leaves it. */
export interface UpdatePrincipalLimitInput {
  queryConcurrency?: number | null;
  exportConcurrency?: number | null;
}

const RESOURCE_TYPE = "principal_limit";

const limitsExist = () =>
  new ConflictError(
    "This principal already has its own limits; change them instead"
  );

const notFound = () => new NotFoundError("Principal limits not found");

const limitsOf = (row: PrincipalLimit) => ({
  queryConcurrency: row.queryConcurrency,
  exportConcurrency: row.exportConcurrency,
});

/** The audit metadata of a row as it stands (or stood, for a removal). */
const auditMetadata = (row: PrincipalLimit) => ({
  principalType: row.principalType,
  principalId: row.principalId,
  ...limitsOf(row),
});

export const createPrincipalLimit = async (
  tx: Prisma.TransactionClient,
  input: CreatePrincipalLimitInput,
  actorId: string
): Promise<PrincipalLimit> => {
  const taken = await db.principalLimits.findIdOfPrincipal(
    { type: input.principalType, id: input.principalId },
    tx
  );
  if (taken) throw limitsExist();
  const created = await mapUniqueViolation(
    () =>
      db.principalLimits.create(
        {
          principalType: input.principalType,
          principalId: input.principalId,
          queryConcurrency: input.queryConcurrency ?? null,
          exportConcurrency: input.exportConcurrency ?? null,
          createdBy: actorId,
          updatedBy: actorId,
        },
        tx
      ),
    limitsExist().message,
    "conflict"
  );
  audit(tx, {
    action: AUDIT_EVENTS.principalLimitCreated,
    resourceType: RESOURCE_TYPE,
    resourceId: created.id,
    actorId,
    metadata: auditMetadata(created),
  });
  return created;
};

/** Changes the fields given; a change that would leave neither limit set is refused. */
export const updatePrincipalLimit = async (
  tx: Prisma.TransactionClient,
  id: string,
  input: UpdatePrincipalLimitInput,
  actorId: string
): Promise<PrincipalLimit> => {
  // Concurrent changes take turns, so each checks the row it changes.
  await db.principalLimits.lock(id, tx);
  const before = await db.principalLimits.findById(id, tx);
  if (!before) throw notFound();
  const queryConcurrency =
    input.queryConcurrency === undefined
      ? before.queryConcurrency
      : input.queryConcurrency;
  const exportConcurrency =
    input.exportConcurrency === undefined
      ? before.exportConcurrency
      : input.exportConcurrency;
  if (queryConcurrency === null && exportConcurrency === null) {
    const message =
      "A change may not clear both limits; remove the principal's limits instead";
    throw new ValidationError(message, [{ path: "", message }]);
  }
  const updated = await db.principalLimits.update(
    id,
    { queryConcurrency, exportConcurrency, updatedBy: actorId },
    tx
  );
  audit(tx, {
    action: AUDIT_EVENTS.principalLimitUpdated,
    resourceType: RESOURCE_TYPE,
    resourceId: id,
    actorId,
    metadata: { ...auditMetadata(updated), previous: limitsOf(before) },
  });
  return updated;
};

export const removePrincipalLimit = async (
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string
): Promise<void> => {
  const row = await db.principalLimits.findById(id, tx);
  if (!row) throw notFound();
  // A concurrent removal may have deleted it since it was read.
  if (!(await db.principalLimits.remove(id, tx))) throw notFound();
  audit(tx, {
    action: AUDIT_EVENTS.principalLimitRemoved,
    resourceType: RESOURCE_TYPE,
    resourceId: id,
    actorId,
    metadata: auditMetadata(row),
  });
};

export const getPrincipalLimit = async (
  id: string
): Promise<PrincipalLimit> => {
  const row = await db.principalLimits.findById(id);
  if (!row) throw notFound();
  return row;
};
