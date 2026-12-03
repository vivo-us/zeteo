import { DATA_READ } from "../../../../../../../definitions/tereoDeclaration.js";
import { idempotent } from "../../../../../../../middleware/idempotency.js";
import { requirePermission } from "../../../../../../../middleware/auth.js";
import { detachPanel } from "./controllers.js";
import { Router } from "express";

const detachRouter = Router({ mergeParams: true });

detachRouter.post("/", requirePermission(DATA_READ), idempotent, detachPanel);

export default detachRouter;
