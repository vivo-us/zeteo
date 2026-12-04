import { EXPORTS_READ } from "../../../../../definitions/tereoDeclaration.js";
import { idempotentStream } from "../../../../../middleware/idempotency.js";
import { requirePermission } from "../../../../../middleware/auth.js";
import { exportSavedQuery } from "./controllers.js";
import express, { Router } from "express";

const exportRouter = Router({ mergeParams: true });

const json64k = express.json({ limit: "64kb" });

exportRouter.post(
  "/",
  requirePermission(EXPORTS_READ),
  json64k,
  idempotentStream,
  exportSavedQuery
);

export default exportRouter;
