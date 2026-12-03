import { getLive, getReady } from "./controllers.js";
import { Router } from "express";

const healthRouter = Router();

healthRouter.get("/live", getLive);
healthRouter.get("/ready", getReady);

export default healthRouter;
