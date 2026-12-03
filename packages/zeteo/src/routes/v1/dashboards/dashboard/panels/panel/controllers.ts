import { withTransaction } from "../../../../../../utils/transaction.js";
import { PanelParamsSchema, UpdatePanelSchema } from "./schemas.js";
import { callerOf } from "../../../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  prepareRemovePanel,
  prepareUpdatePanel,
} from "../../../../../../dashboards/service.js";
import {
  validateBody,
  validateParams,
} from "../../../../../../utils/validateReq.js";

export const updatePanel = async (req: Request, res: Response) => {
  const { dashboardId, panelId } = validateParams(PanelParamsSchema, req);
  const body = validateBody(UpdatePanelSchema, req);
  const op = await prepareUpdatePanel(
    callerOf(req),
    dashboardId,
    panelId,
    body
  );
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};

export const removePanel = async (req: Request, res: Response) => {
  const { dashboardId, panelId } = validateParams(PanelParamsSchema, req);
  const op = await prepareRemovePanel(callerOf(req), dashboardId, panelId);
  await withTransaction(op.write);
  res.status(204).end();
};
