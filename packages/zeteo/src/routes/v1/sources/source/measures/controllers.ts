import { callerOf } from "../../../../../middleware/auth.js";
import { SourceParamsSchema } from "../schemas.js";
import { CreateMeasureSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import {
  createMeasure,
  listMeasures,
  prepareCreate,
  writtenView,
} from "../../../../../measures/service.js";

export const getMeasures = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const list = await listMeasures(callerOf(req), sourceId);
  res.status(200).json({
    data: list.items,
    canEdit: list.canEdit,
    canManageEditors: list.canManageEditors,
  });
};

export const postMeasure = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const body = validateBody(CreateMeasureSchema, req);
  const caller = callerOf(req);
  const prepared = await prepareCreate(caller, sourceId);
  const written = await withTransaction((tx) =>
    createMeasure(tx, caller, prepared, body)
  );
  res.status(201).json(await writtenView(caller, prepared.source, written));
};
