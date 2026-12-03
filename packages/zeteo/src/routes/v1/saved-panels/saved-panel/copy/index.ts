import { DATA_READ } from "../../../../../definitions/tereoDeclaration.js";
import { idempotent } from "../../../../../middleware/idempotency.js";
import { requirePermission } from "../../../../../middleware/auth.js";
import { copySavedPanel } from "./controllers.js";
import express, { Router } from "express";

const copyRouter = Router({ mergeParams: true });

const json64k = express.json({ limit: "64kb" });

copyRouter.post(
  "/",
  requirePermission(DATA_READ),
  json64k,
  idempotent,
  copySavedPanel
);

export default copyRouter;
