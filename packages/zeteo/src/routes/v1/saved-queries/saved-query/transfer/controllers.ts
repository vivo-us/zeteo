import { prepareTransferSavedQuery } from "../../../../../saved-queries/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { TransferSavedQuerySchema } from "./schemas.js";
import { SavedQueryParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const transferSavedQuery = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  const body = validateBody(TransferSavedQuerySchema, req);
  const op = await prepareTransferSavedQuery(callerOf(req), savedQueryId, {
    userId: body.userId,
    keepAccess: body.keepAccess,
  });
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};
