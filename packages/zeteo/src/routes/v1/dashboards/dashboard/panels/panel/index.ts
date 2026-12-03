import { DATA_READ } from "../../../../../../definitions/tereoDeclaration.js";
import { requirePermission } from "../../../../../../middleware/auth.js";
import { ifMatch } from "../../../../../../middleware/conditional.js";
import { removePanel, updatePanel } from "./controllers.js";
import { getDashboard } from "../../controllers.js";
import detachRouter from "./detach/index.js";
import express, { Router } from "express";
import saveRouter from "./save/index.js";
import {
  dashboardVersion,
  ancestor,
} from "../../../../../../middleware/versions.js";

const panelRouter = Router({ mergeParams: true });

const json64k = express.json({ limit: "64kb" });

panelRouter.use("/detach", detachRouter);
panelRouter.use("/save", saveRouter);

panelRouter.patch(
  "/",
  requirePermission(DATA_READ),
  json64k,
  ifMatch(getDashboard, dashboardVersion, { lockOn: ancestor(2) }),
  updatePanel
);
panelRouter.delete(
  "/",
  requirePermission(DATA_READ),
  ifMatch(getDashboard, dashboardVersion, { lockOn: ancestor(2) }),
  removePanel
);

export default panelRouter;
