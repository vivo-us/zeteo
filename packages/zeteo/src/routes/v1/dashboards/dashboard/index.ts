import { withEtagOf, ifMatch } from "../../../../middleware/conditional.js";
import { DATA_READ } from "../../../../definitions/tereoDeclaration.js";
import { dashboardVersion } from "../../../../middleware/versions.js";
import { requirePermission } from "../../../../middleware/auth.js";
import transferRouter from "./transfer/index.js";
import sharesRouter from "./shares/index.js";
import panelsRouter from "./panels/index.js";
import express, { Router } from "express";
import tabsRouter from "./tabs/index.js";
import copyRouter from "./copy/index.js";
import runRouter from "./run/index.js";
import {
  deleteDashboard,
  getDashboard,
  updateDashboard,
} from "./controllers.js";

const dashboardRouter = Router({ mergeParams: true });

const json256k = express.json({ limit: "256kb" });

dashboardRouter.use("/copy", copyRouter);
dashboardRouter.use("/panels", panelsRouter);
dashboardRouter.use("/run", runRouter);
dashboardRouter.use("/shares", sharesRouter);
dashboardRouter.use("/tabs", tabsRouter);
dashboardRouter.use("/transfer", transferRouter);

dashboardRouter.get(
  "/",
  requirePermission(DATA_READ),
  withEtagOf(dashboardVersion),
  getDashboard
);
dashboardRouter.patch(
  "/",
  requirePermission(DATA_READ),
  json256k,
  ifMatch(getDashboard, dashboardVersion),
  updateDashboard
);
dashboardRouter.delete(
  "/",
  requirePermission(DATA_READ),
  ifMatch(getDashboard, dashboardVersion),
  deleteDashboard
);

export default dashboardRouter;
