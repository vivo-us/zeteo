import { SOURCES_WRITE } from "../../../../../definitions/tereoDeclaration.js";
import { idempotent } from "../../../../../middleware/idempotency.js";
import { requirePermission } from "../../../../../middleware/auth.js";
import { archiveSource } from "./controllers.js";
import { Router } from "express";

const archiveRouter = Router({ mergeParams: true });

archiveRouter.post(
  "/",
  requirePermission(SOURCES_WRITE),
  idempotent,
  archiveSource
);

export default archiveRouter;
