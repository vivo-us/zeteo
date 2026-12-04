import { DATA_READ } from "../../../../../definitions/tereoDeclaration.js";
import { idempotent } from "../../../../../middleware/idempotency.js";
import { requirePermission } from "../../../../../middleware/auth.js";
import { runSavedQuery } from "./controllers.js";
import express, { Router } from "express";

const runRouter = Router({ mergeParams: true });

const json64k = express.json({ limit: "64kb" });

runRouter.post(
  "/",
  requirePermission(DATA_READ),
  json64k,
  idempotent,
  runSavedQuery
);

export default runRouter;
