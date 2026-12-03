import { MeasureParamsSchema, UpdateMeasureSchema } from "./schemas.js";
import { callerOf } from "../../../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../utils/validateReq.js";
import { withTransaction } from "../../../../../../utils/transaction.js";
import {
  deleteMeasure as remove,
  getMeasure as get,
  prepareChange,
  updateMeasure,
  writtenView,
} from "../../../../../../measures/service.js";

export const getMeasure = async (req: Request, res: Response) => {
  const { sourceId, measureId } = validateParams(MeasureParamsSchema, req);
  res.status(200).json(await get(callerOf(req), sourceId, measureId));
};

export const patchMeasure = async (req: Request, res: Response) => {
  const { sourceId, measureId } = validateParams(MeasureParamsSchema, req);
  const body = validateBody(UpdateMeasureSchema, req);
  const caller = callerOf(req);
  const prepared = await prepareChange(caller, sourceId);
  const written = await withTransaction((tx) =>
    updateMeasure(tx, caller, prepared, measureId, body)
  );
  res.status(200).json(await writtenView(caller, prepared.source, written));
};

export const deleteMeasure = async (req: Request, res: Response) => {
  const { sourceId, measureId } = validateParams(MeasureParamsSchema, req);
  const caller = callerOf(req);
  const prepared = await prepareChange(caller, sourceId);
  await withTransaction((tx) => remove(tx, caller, prepared, measureId));
  res.status(204).end();
};
