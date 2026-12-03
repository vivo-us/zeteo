import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { SavedQueryParamsSchema } from "../schemas.js";
import { ReplaceSharesSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  prepareReplaceShares,
  listShares as list,
} from "../../../../../saved-queries/service.js";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const listShares = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  res.status(200).json({ data: await list(callerOf(req), savedQueryId) });
};

export const replaceShares = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  const { principals } = validateBody(ReplaceSharesSchema, req);
  const op = await prepareReplaceShares(
    callerOf(req),
    savedQueryId,
    principals
  );
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};
