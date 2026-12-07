import { DATA_READ } from "../../../../../definitions/tereoDeclaration.js";
import { idempotent } from "../../../../../middleware/idempotency.js";
import { requirePermission } from "../../../../../middleware/auth.js";
import { addTab } from "./controllers.js";
import express, { Router } from "express";
import tabRouter from "./tab/index.js";

const tabsRouter = Router({ mergeParams: true });

const json16k = express.json({ limit: "16kb" });

tabsRouter.use("/:tabId", tabRouter);

tabsRouter.post("/", requirePermission(DATA_READ), json16k, idempotent, addTab);

export default tabsRouter;
