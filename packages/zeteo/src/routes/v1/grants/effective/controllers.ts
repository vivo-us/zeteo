import { effectiveAccess } from "../../../../row-rules/effective.js";
import { validateQuery } from "../../../../utils/validateReq.js";
import { EffectiveAccessQuerySchema } from "./schemas.js";
import type { Request, Response } from "express";

export const getEffectiveAccess = async (req: Request, res: Response) => {
  const query = validateQuery(EffectiveAccessQuerySchema, req);
  const access = await effectiveAccess(
    query.userId,
    query.tableId,
    query.organizationId ?? null
  );
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(access);
};
