import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { SourceParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../../../../utils/validateReq.js";
import {
  createMeasure,
  listMeasures,
  prepareCreate,
  writtenView,
} from "../../../../../measures/service.js";
import {
  CreateMeasureSchema,
  ListMeasuresQuerySchema,
  measuresList,
} from "./schemas.js";

export const getMeasures = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const query = validateQuery(ListMeasuresQuerySchema, req);
  const list = await listMeasures(callerOf(req), sourceId);
  res
    .status(200)
    .json(measuresList.memoryPage(req, query, list.items, (i) => i));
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
