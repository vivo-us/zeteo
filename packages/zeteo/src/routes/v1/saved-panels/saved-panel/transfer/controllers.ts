import { prepareTransferSavedPanel } from "../../../../../saved-panels/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { TransferSavedPanelSchema } from "./schemas.js";
import { SavedPanelParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const transferSavedPanel = async (req: Request, res: Response) => {
  const { savedPanelId } = validateParams(SavedPanelParamsSchema, req);
  const body = validateBody(TransferSavedPanelSchema, req);
  const op = await prepareTransferSavedPanel(callerOf(req), savedPanelId, {
    userId: body.userId,
    keepAccess: body.keepAccess,
  });
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};
