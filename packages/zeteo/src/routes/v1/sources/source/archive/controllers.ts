import { archiveSource as archive } from "../../../../../sources/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { validateParams } from "../../../../../utils/validateReq.js";
import { closeSourcePool } from "../../../../../sources/pools.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { SourceParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";

export const archiveSource = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const { userId } = callerOf(req);
  await withTransaction((tx) => archive(tx, sourceId, userId));
  await closeSourcePool(sourceId);
  res.status(204).end();
};
