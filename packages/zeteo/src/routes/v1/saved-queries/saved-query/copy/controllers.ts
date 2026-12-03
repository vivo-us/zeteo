import { prepareCopySavedQuery } from "../../../../../saved-queries/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { SavedQueryParamsSchema } from "../schemas.js";
import { CopySavedQuerySchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const copySavedQuery = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  const { name } = validateBody(CopySavedQuerySchema, req);
  const op = await prepareCopySavedQuery(callerOf(req), savedQueryId, name);
  res.status(201).json(await op.finish(await withTransaction(op.write)));
};
