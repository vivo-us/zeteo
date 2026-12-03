import { prepareCopySavedPanel } from "../../../../../saved-panels/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { SavedPanelParamsSchema } from "../schemas.js";
import { CopySavedPanelSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const copySavedPanel = async (req: Request, res: Response) => {
  const { savedPanelId } = validateParams(SavedPanelParamsSchema, req);
  const { name } = validateBody(CopySavedPanelSchema, req);
  const op = await prepareCopySavedPanel(callerOf(req), savedPanelId, name);
  res.status(201).json(await op.finish(await withTransaction(op.write)));
};
