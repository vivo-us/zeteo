import { liveness, readiness } from "../../utils/health.js";
import type { Request, Response } from "express";

// Both are public, so they name no version.

/** The liveness probe: answers while the process can, whatever its dependencies. */
export const getLive = (_req: Request, res: Response) => {
  res.json(liveness());
};

/** The readiness probe: 503 while the process drains. */
export const getReady = (_req: Request, res: Response) => {
  const report = readiness();
  res.status(report.status === "ok" ? 200 : 503).json(report);
};
