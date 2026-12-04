import { EXPORTS_READ } from "../../../definitions/tereoDeclaration.js";
import { idempotentStream } from "../../../middleware/idempotency.js";
import { requirePermission } from "../../../middleware/auth.js";
import { postExport } from "./controllers.js";
import express, { Router } from "express";

const exportRouter = Router();

const json64k = express.json({ limit: "64kb" });

exportRouter.post(
  "/",
  requirePermission(EXPORTS_READ),
  json64k,
  idempotentStream,
  postExport
);

export default exportRouter;
