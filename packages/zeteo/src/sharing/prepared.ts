import type { Prisma } from "../utils/db/prisma.js";

/**
 * A change checked and prepared outside any transaction (what asks tereo or a
 * source happens here), ready for the controller to commit. The controller
 * opens the transaction: `finish(await withTransaction(op.write))`.
 */
export interface Prepared<Written, Result = Written> {
  /** The change itself and its audit entries; runs inside the controller's transaction and does nothing else. */
  write: (tx: Prisma.TransactionClient) => Promise<Written>;
  /** What follows the commit: the view the caller gets. May ask tereo. */
  finish: (written: Written) => Promise<Result>;
}
