import { requireAnyPermission } from "../../../../../middleware/auth.js";
import { withEtag } from "../../../../../middleware/conditional.js";
import { getMeasureAccess } from "./controllers.js";
import { Router } from "express";
import {
  DATA_READ,
  MEASURES_WRITE,
  SOURCES_READ,
} from "../../../../../definitions/tereoDeclaration.js";

const measureAccessRouter = Router({ mergeParams: true });

// Whoever may list the source's measures.
measureAccessRouter.get(
  "/",
  requireAnyPermission([DATA_READ, SOURCES_READ, MEASURES_WRITE]),
  withEtag,
  getMeasureAccess
);

export default measureAccessRouter;
