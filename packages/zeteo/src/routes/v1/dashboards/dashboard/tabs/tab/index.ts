import { DATA_READ } from "../../../../../../definitions/tereoDeclaration.js";
import { requirePermission } from "../../../../../../middleware/auth.js";
import { ifMatch } from "../../../../../../middleware/conditional.js";
import { removeTab, updateTab } from "./controllers.js";
import { getDashboard } from "../../controllers.js";
import express, { Router } from "express";
import {
  dashboardVersion,
  ancestor,
} from "../../../../../../middleware/versions.js";

const tabRouter = Router({ mergeParams: true });

const json16k = express.json({ limit: "16kb" });

tabRouter.patch(
  "/",
  requirePermission(DATA_READ),
  json16k,
  ifMatch(getDashboard, dashboardVersion, { lockOn: ancestor(2) }),
  updateTab
);
tabRouter.delete(
  "/",
  requirePermission(DATA_READ),
  ifMatch(getDashboard, dashboardVersion, { lockOn: ancestor(2) }),
  removeTab
);

export default tabRouter;
