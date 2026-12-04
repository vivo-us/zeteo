import { ListMissingValuesQuerySchema, missingValuesList } from "./schemas.js";
import { missingValues } from "../../../../../identity/missing.js";
import { IdentityKeyParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateParams,
  validateQuery,
} from "../../../../../utils/validateReq.js";

export const listMissingValues = async (req: Request, res: Response) => {
  const { keyId } = validateParams(IdentityKeyParamsSchema, req);
  const query = validateQuery(ListMissingValuesQuerySchema, req);
  const users = await missingValues(keyId);
  res.setHeader("Cache-Control", "no-store");
  res
    .status(200)
    .json(missingValuesList.memoryPage(req, query, users, (u) => u));
};
