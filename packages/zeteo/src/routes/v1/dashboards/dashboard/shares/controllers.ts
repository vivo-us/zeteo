import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { DashboardParamsSchema } from "../schemas.js";
import { ReplaceSharesSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  prepareReplaceShares,
  listShares as list,
} from "../../../../../dashboards/service.js";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const listShares = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  res.status(200).json({ data: await list(callerOf(req), dashboardId) });
};

export const replaceShares = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  const { principals } = validateBody(ReplaceSharesSchema, req);
  const op = await prepareReplaceShares(callerOf(req), dashboardId, principals);
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};
