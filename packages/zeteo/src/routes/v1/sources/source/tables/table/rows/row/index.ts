import { requirePermission } from "../../../../../../../../middleware/auth.js";
import { deleteRow, getRow, patchRow } from "./controllers.js";
import { ifMatchRow, withRowEtag } from "../middleware.js";
import express, { Router } from "express";
import {
  DATA_READ,
  DATA_WRITE,
} from "../../../../../../../../definitions/tereoDeclaration.js";

const rowRouter = Router({ mergeParams: true });

const json5m = express.json({ limit: "5mb" });

rowRouter.get("/", requirePermission(DATA_READ), withRowEtag, getRow);
rowRouter.patch(
  "/",
  requirePermission(DATA_WRITE),
  json5m,
  ifMatchRow,
  patchRow
);
rowRouter.delete("/", requirePermission(DATA_WRITE), ifMatchRow, deleteRow);

export default rowRouter;
