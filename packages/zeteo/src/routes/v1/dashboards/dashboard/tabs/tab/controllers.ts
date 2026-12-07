import { withTransaction } from "../../../../../../utils/transaction.js";
import { TabParamsSchema, UpdateTabSchema } from "./schemas.js";
import { callerOf } from "../../../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../utils/validateReq.js";
import {
  prepareRemoveTab,
  prepareUpdateTab,
} from "../../../../../../dashboards/tabs.js";

export const updateTab = async (req: Request, res: Response) => {
  const { dashboardId, tabId } = validateParams(TabParamsSchema, req);
  const body = validateBody(UpdateTabSchema, req);
  const op = await prepareUpdateTab(callerOf(req), dashboardId, tabId, body);
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};

export const removeTab = async (req: Request, res: Response) => {
  const { dashboardId, tabId } = validateParams(TabParamsSchema, req);
  const op = await prepareRemoveTab(callerOf(req), dashboardId, tabId);
  await withTransaction(op.write);
  res.status(204).end();
};
