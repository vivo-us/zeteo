import { allowOwnerOr } from "../../../../../../middleware/uploadOwner.js";
import { tableVersion } from "../../../../../../middleware/versions.js";
import { sourceOfParams } from "../../middleware.js";
import columnsRouter from "./columns/index.js";
import mergedRouter from "./merged/index.js";
import express, { Router } from "express";
import rowsRouter from "./rows/index.js";
import {
  SOURCES_READ,
  SOURCES_WRITE,
} from "../../../../../../definitions/tereoDeclaration.js";
import {
  withEtagOf,
  ifMatch,
} from "../../../../../../middleware/conditional.js";
import {
  getTable,
  patchTable,
  removeTable,
  reuploadTable,
} from "./controllers.js";

const tableRouter = Router({ mergeParams: true });

const json64k = express.json({ limit: "64kb" });
const json1m = express.json({ limit: "1mb" });

tableRouter.use("/columns", columnsRouter);
tableRouter.use("/merged", mergedRouter);
tableRouter.use("/rows", rowsRouter);

tableRouter.get(
  "/",
  allowOwnerOr(SOURCES_READ, sourceOfParams),
  withEtagOf(tableVersion),
  getTable
);
tableRouter.patch(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  json64k,
  ifMatch(getTable, tableVersion),
  patchTable
);

// An upload source only: a new upload of the table, and its removal.
tableRouter.put(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  json1m,
  ifMatch(getTable, tableVersion),
  reuploadTable
);
tableRouter.delete(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  ifMatch(getTable, tableVersion),
  removeTable
);

export default tableRouter;
