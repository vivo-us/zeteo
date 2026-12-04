import { getUiConfig } from "./controllers.js";
import { Router } from "express";

// Public: mounted on /v1 before `authenticate`.
const uiConfigRouter = Router();

uiConfigRouter.get("/", getUiConfig);

export default uiConfigRouter;
