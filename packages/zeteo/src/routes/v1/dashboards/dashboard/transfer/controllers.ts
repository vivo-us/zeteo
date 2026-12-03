import { prepareTransferDashboard } from "../../../../../dashboards/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { TransferDashboardSchema } from "./schemas.js";
import { DashboardParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const transferDashboard = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  const body = validateBody(TransferDashboardSchema, req);
  const op = await prepareTransferDashboard(callerOf(req), dashboardId, {
    userId: body.userId,
    keepAccess: body.keepAccess,
  });
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};
