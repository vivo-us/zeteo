import { prepareDetachPanel } from "../../../../../../../dashboards/service.js";
import { withTransaction } from "../../../../../../../utils/transaction.js";
import { validateParams } from "../../../../../../../utils/validateReq.js";
import { callerOf } from "../../../../../../../middleware/auth.js";
import { PanelParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";

export const detachPanel = async (req: Request, res: Response) => {
  const { dashboardId, panelId } = validateParams(PanelParamsSchema, req);
  const op = await prepareDetachPanel(callerOf(req), dashboardId, panelId);
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};
