import { withTransaction } from "../../../../../utils/transaction.js";
import { prepareAddTab } from "../../../../../dashboards/tabs.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { DashboardParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import { AddTabSchema } from "./schemas.js";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const addTab = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  const body = validateBody(AddTabSchema, req);
  const op = await prepareAddTab(callerOf(req), dashboardId, body);
  res.status(201).json(await op.finish(await withTransaction(op.write)));
};
