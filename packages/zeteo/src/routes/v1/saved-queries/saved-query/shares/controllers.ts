import { SharesQuerySchema, sharesList } from "../../../../../sharing/list.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { versionAs } from "../../../../../middleware/conditional.js";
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
  validateQuery,
} from "../../../../../utils/validateReq.js";

export const listShares = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  const query = validateQuery(SharesQuerySchema, req);
  const shares = await list(callerOf(req), savedQueryId);
  // An update's `If-Match` names the whole set, whichever page was read.
  versionAs(res, shares);
  res.status(200).json(sharesList.memoryPage(req, query, shares, (s) => s));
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
