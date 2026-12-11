import { DATA_WRITE } from "../../../../../../../definitions/tereoDeclaration.js";
import { idempotent } from "../../../../../../../middleware/idempotency.js";
import { requirePermission } from "../../../../../../../middleware/auth.js";
import { postRows } from "./controllers.js";
import express, { Router } from "express";
import rowRouter from "./row/index.js";

const rowsRouter = Router({ mergeParams: true });

const json5m = express.json({ limit: "5mb" });

rowsRouter.use("/:key", rowRouter);

// A managed table only.
rowsRouter.post(
  "/",
  requirePermission(DATA_WRITE),
  json5m,
  idempotent,
  postRows
);

export default rowsRouter;
