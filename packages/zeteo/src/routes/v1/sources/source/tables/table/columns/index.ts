import { SOURCES_WRITE } from "../../../../../../../definitions/tereoDeclaration.js";
import { allowOwnerOr } from "../../../../../../../middleware/uploadOwner.js";
import { idempotent } from "../../../../../../../middleware/idempotency.js";
import { ifMatch } from "../../../../../../../middleware/conditional.js";
import { sourceOfParams } from "../../../middleware.js";
import { getTable } from "../controllers.js";
import { addColumn } from "./controllers.js";
import columnRouter from "./column/index.js";
import express, { Router } from "express";
import {
  tableVersion,
  ancestor,
} from "../../../../../../../middleware/versions.js";

const columnsRouter = Router({ mergeParams: true });

const json64k = express.json({ limit: "64kb" });

columnsRouter.use("/:columnId", columnRouter);

// A managed table only.
columnsRouter.post(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  json64k,
  idempotent,
  ifMatch(getTable, tableVersion, { lockOn: ancestor(1) }),
  addColumn
);

export default columnsRouter;
