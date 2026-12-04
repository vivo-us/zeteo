import { findDashboardForViewer } from "../../../../../dashboards/service.js";
import { runDashboard as run } from "../../../../../dashboards/run.js";
import { serveLines } from "../../../../../utils/serveLines.js";
import { NotFoundError } from "../../../../../utils/errors.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { DashboardParamsSchema } from "../schemas.js";
import { RunDashboardSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const runDashboard = async (req: Request, res: Response) => {
  const { dashboardId } = validateParams(DashboardParamsSchema, req);
  const body = validateBody(RunDashboardSchema, req);
  const caller = callerOf(req);
  const dashboard = await findDashboardForViewer(caller, dashboardId);
  // Refused before the stream starts, while a status can still say so.
  if (
    body.tabId !== undefined &&
    !dashboard.tabs.some((t) => t.id === body.tabId)
  ) {
    throw new NotFoundError("Tab not found");
  }
  await serveLines(req, res, (emit, signal) =>
    run(
      caller,
      dashboard,
      { tabId: body.tabId, panels: body.panels, timeRange: body.timeRange },
      emit,
      signal
    )
  );
};
