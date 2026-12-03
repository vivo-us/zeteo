import { prepareCopyDashboard } from "../../../../../dashboards/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { DashboardParamsSchema } from "../schemas.js";
import { CopyDashboardSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const copyDashboard = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  const { name } = validateBody(CopyDashboardSchema, req);
  const op = await prepareCopyDashboard(callerOf(req), dashboardId, name);
  res.status(201).json(await op.finish(await withTransaction(op.write)));
};
