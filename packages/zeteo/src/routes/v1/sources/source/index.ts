import { withEtagOf, ifMatch } from "../../../../middleware/conditional.js";
import { deleteSource, getSource, updateSource } from "./controllers.js";
import { allowOwnerOr } from "../../../../middleware/uploadOwner.js";
import { sourceVersion } from "../../../../middleware/versions.js";
import measureEditorsRouter from "./measure-editors/index.js";
import measureAccessRouter from "./measure-access/index.js";
import mergedTablesRouter from "./merged-tables/index.js";
import relationsRouter from "./relations/index.js";
import measuresRouter from "./measures/index.js";
import transferRouter from "./transfer/index.js";
import { sourceOfParams } from "./middleware.js";
import metricsRouter from "./metrics/index.js";
import refreshRouter from "./refresh/index.js";
import archiveRouter from "./archive/index.js";
import tablesRouter from "./tables/index.js";
import express, { Router } from "express";
import testRouter from "./test/index.js";
import {
  SOURCES_READ,
  SOURCES_WRITE,
} from "../../../../definitions/tereoDeclaration.js";

const sourceRouter = Router({ mergeParams: true });

const json64k = express.json({ limit: "64kb" });

sourceRouter.use("/archive", archiveRouter);
sourceRouter.use("/measure-access", measureAccessRouter);
sourceRouter.use("/measure-editors", measureEditorsRouter);
sourceRouter.use("/measures", measuresRouter);
sourceRouter.use("/merged-tables", mergedTablesRouter);
sourceRouter.use("/metrics", metricsRouter);
sourceRouter.use("/refresh", refreshRouter);
sourceRouter.use("/relations", relationsRouter);
sourceRouter.use("/tables", tablesRouter);
sourceRouter.use("/test", testRouter);
sourceRouter.use("/transfer", transferRouter);

// An upload source's owner reads, renames and deletes their own source.
sourceRouter.get(
  "/",
  allowOwnerOr(SOURCES_READ, sourceOfParams),
  withEtagOf(sourceVersion),
  getSource
);
sourceRouter.patch(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  json64k,
  ifMatch(getSource, sourceVersion),
  updateSource
);
sourceRouter.delete(
  "/",
  allowOwnerOr(SOURCES_WRITE, sourceOfParams),
  ifMatch(getSource, sourceVersion),
  deleteSource
);

export default sourceRouter;
