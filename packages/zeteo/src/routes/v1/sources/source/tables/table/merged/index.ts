import { SOURCES_WRITE } from "../../../../../../../definitions/tereoDeclaration.js";
import { allowOwnerOr } from "../../../../../../../middleware/uploadOwner.js";
import { ifMatch } from "../../../../../../../middleware/conditional.js";
import { sourceOfParams } from "../../../middleware.js";
import { putMergedTable } from "./controllers.js";
import { getTable } from "../controllers.js";
import express, { Router } from "express";
import {
  tableVersion,
  ancestor,
} from "../../../../../../../middleware/versions.js";

const mergedRouter = Router({ mergeParams: true });

const json1m = express.json({ limit: "1mb" });

mergedRouter.put(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  json1m,
  ifMatch(getTable, tableVersion, { lockOn: ancestor(1) }),
  putMergedTable
);

export default mergedRouter;
