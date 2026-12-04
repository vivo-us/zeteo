import { SOURCES_WRITE } from "../../../../../definitions/tereoDeclaration.js";
import { idempotent } from "../../../../../middleware/idempotency.js";
import { requirePermission } from "../../../../../middleware/auth.js";
import { testSource } from "./controllers.js";
import { Router } from "express";

const testRouter = Router({ mergeParams: true });

testRouter.post("/", requirePermission(SOURCES_WRITE), idempotent, testSource);

export default testRouter;
