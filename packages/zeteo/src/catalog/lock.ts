import type { Prisma } from "../utils/db/prisma.js";
import { db } from "../utils/db/index.js";

/**
 * Takes the transaction-scoped lock every write to a source's catalogue
 * (refresh, declaring and removing a relation) holds, so those writes apply
 * one after another.
 */
export const lockSourceCatalog = (
  tx: Prisma.TransactionClient,
  sourceId: string
): Promise<void> => db.catalog.lockSource(tx, sourceId);
