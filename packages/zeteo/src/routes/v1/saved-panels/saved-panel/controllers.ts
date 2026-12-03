import { validateBody, validateParams } from "../../../../utils/validateReq.js";
import { SavedPanelParamsSchema, UpdateSavedPanelSchema } from "./schemas.js";
import { withTransaction } from "../../../../utils/transaction.js";
import { callerOf } from "../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  prepareDeleteSavedPanel,
  prepareUpdateSavedPanel,
  getSavedPanel as get,
} from "../../../../saved-panels/service.js";

export const getSavedPanel = async (req: Request, res: Response) => {
  const { savedPanelId } = validateParams(SavedPanelParamsSchema, req);
  res.status(200).json(await get(callerOf(req), savedPanelId));
};

export const updateSavedPanel = async (req: Request, res: Response) => {
  const { savedPanelId } = validateParams(SavedPanelParamsSchema, req);
  const body = validateBody(UpdateSavedPanelSchema, req);
  const op = await prepareUpdateSavedPanel(callerOf(req), savedPanelId, body);
  res.status(200).json(await op.finish(await withTransaction(op.write)));
};

export const deleteSavedPanel = async (req: Request, res: Response) => {
  const { savedPanelId } = validateParams(SavedPanelParamsSchema, req);
  const op = await prepareDeleteSavedPanel(callerOf(req), savedPanelId);
  await withTransaction(op.write);
  res.status(204).end();
};
