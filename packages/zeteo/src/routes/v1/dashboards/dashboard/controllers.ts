import { validateBody, validateParams } from "../../../../utils/validateReq.js";
import { DashboardParamsSchema, UpdateDashboardSchema } from "./schemas.js";
import { withTransaction } from "../../../../utils/transaction.js";
import { callerOf } from "../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  prepareDeleteDashboard,
  prepareUpdateDashboard,
  getDashboard as get,
} from "../../../../dashboards/service.js";

export const getDashboard = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  res.status(200).json(await get(callerOf(req), dashboardId));
};

export const updateDashboard = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  const body = validateBody(UpdateDashboardSchema, req);
  const op = await prepareUpdateDashboard(callerOf(req), dashboardId, body);
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};

export const deleteDashboard = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  const op = await prepareDeleteDashboard(callerOf(req), dashboardId);
  await withTransaction(op.write);
  res.status(204).end();
};
