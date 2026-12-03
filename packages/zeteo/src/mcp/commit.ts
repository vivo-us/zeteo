import { withTransaction } from "../utils/transaction.js";
import type { Prepared } from "../sharing/prepared.js";

/** Commits a prepared change in the tool's own transaction (a tool plays the controller's part), then finishes it. */
export const commit = async <Written, Result>(
  op: Prepared<Written, Result>
): Promise<Result> => op.finish(await withTransaction(op.write));
