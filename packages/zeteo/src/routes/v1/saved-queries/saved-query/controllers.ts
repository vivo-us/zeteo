import { validateBody, validateParams } from "../../../../utils/validateReq.js";
import { SavedQueryParamsSchema, UpdateSavedQuerySchema } from "./schemas.js";
import { withTransaction } from "../../../../utils/transaction.js";
import { callerOf } from "../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  prepareDeleteSavedQuery,
  prepareUpdateSavedQuery,
  getSavedQuery as get,
} from "../../../../saved-queries/service.js";

export const getSavedQuery = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  res.status(200).json(await get(callerOf(req), savedQueryId));
};

export const updateSavedQuery = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  const { availableForDashboards, ...rest } = validateBody(
    UpdateSavedQuerySchema,
    req
  );
  const op = await prepareUpdateSavedQuery(callerOf(req), savedQueryId, {
    ...rest,
    availableForDashboards,
  });
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};

export const deleteSavedQuery = async (req: Request, res: Response) => {
  const { savedQueryId } = validateParams(SavedQueryParamsSchema, req);
  const op = await prepareDeleteSavedQuery(callerOf(req), savedQueryId);
  await withTransaction(op.write);
  res.status(204).end();
};
