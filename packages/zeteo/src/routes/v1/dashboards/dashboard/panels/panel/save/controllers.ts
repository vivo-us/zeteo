import { prepareSaveFromPanel } from "../../../../../../../saved-panels/service.js";
import { withTransaction } from "../../../../../../../utils/transaction.js";
import { callerOf } from "../../../../../../../middleware/auth.js";
import { SaveAsSavedPanelSchema } from "./schemas.js";
import { PanelParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../../utils/validateReq.js";

export const saveAsSavedPanel = async (req: Request, res: Response) => {
  const { dashboardId, panelId } = validateParams(PanelParamsSchema, req);
  const body = validateBody(SaveAsSavedPanelSchema, req);
  const op = await prepareSaveFromPanel(
    callerOf(req),
    dashboardId,
    panelId,
    body
  );
  res.status(201).json(await op.finish(await withTransaction(op.write)));
};
