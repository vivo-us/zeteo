import type { Prisma } from "../utils/db/prisma.js";
import { db } from "../utils/db/index.js";

/**
 * Takes the transaction-scoped lock every change to a source's measures or
 * their editors holds, so the checks of one change see the others' results.
 */
export const lockSourceMeasures = (
  tx: Prisma.TransactionClient,
  sourceId: string
): Promise<void> => db.measures.lockSource(tx, sourceId);
