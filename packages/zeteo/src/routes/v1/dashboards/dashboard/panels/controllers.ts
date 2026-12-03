import { prepareAddPanel } from "../../../../../dashboards/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { DashboardParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import { PanelInputSchema } from "./schemas.js";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const addPanel = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  const body = validateBody(PanelInputSchema, req);
  const op = await prepareAddPanel(callerOf(req), dashboardId, body);
  res.status(201).json(await op.finish(await withTransaction(op.write)));
};
