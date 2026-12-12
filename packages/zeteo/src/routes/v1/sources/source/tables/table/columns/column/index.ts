import { SOURCES_WRITE } from "../../../../../../../../definitions/tereoDeclaration.js";
import { allowOwnerOr } from "../../../../../../../../middleware/uploadOwner.js";
import { ifMatch } from "../../../../../../../../middleware/conditional.js";
import { deleteColumn, updateColumn } from "./controllers.js";
import { sourceOfParams } from "../../../../middleware.js";
import { getTable } from "../../controllers.js";
import express, { Router } from "express";
import {
  tableVersion,
  ancestor,
} from "../../../../../../../../middleware/versions.js";

const columnRouter = Router({ mergeParams: true });

const json64k = express.json({ limit: "64kb" });

// An upload source only.
columnRouter.patch(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  json64k,
  ifMatch(getTable, tableVersion, { lockOn: ancestor(2) }),
  updateColumn
);

// A managed table only.
columnRouter.delete(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  ifMatch(getTable, tableVersion, { lockOn: ancestor(2) }),
  deleteColumn
);

export default columnRouter;
