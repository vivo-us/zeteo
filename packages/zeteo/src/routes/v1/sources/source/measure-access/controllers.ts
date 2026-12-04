import { validateParams } from "../../../../../utils/validateReq.js";
import { measureAccess } from "../../../../../measures/service.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { SourceParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";

export const getMeasureAccess = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(await measureAccess(callerOf(req), sourceId));
};
