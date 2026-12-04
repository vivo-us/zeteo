import { listUses } from "../../../../../saved-queries/service.js";
import { SavedQueryParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateParams,
  validateQuery,
} from "../../../../../utils/validateReq.js";
import {
  ListSavedQueryUsesQuerySchema,
  savedQueryUsesList,
} from "./schemas.js";

export const listSavedQueryUses = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  const query = validateQuery(ListSavedQueryUsesQuerySchema, req);
  const uses = await listUses(savedQueryId);
  res
    .status(200)
    .json(savedQueryUsesList.memoryPage(req, query, uses, (u) => u));
};
