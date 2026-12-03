import { prepareCreate } from "../../../../../measures/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import {
  createMetric,
  listMetrics,
  writtenMetricView,
} from "../../../../../measures/metrics.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { SourceParamsSchema } from "../schemas.js";
import { CreateMetricSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";

export const getMetrics = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const list = await listMetrics(callerOf(req), sourceId);
  res.status(200).json({
    data: list.items,
    canEdit: list.canEdit,
    canManageEditors: list.canManageEditors,
  });
};

export const postMetric = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const body = validateBody(CreateMetricSchema, req);
  const caller = callerOf(req);
  const prepared = await prepareCreate(caller, sourceId);
  const record = await withTransaction((tx) =>
    createMetric(tx, caller, prepared, body)
  );
  res
    .status(201)
    .json(await writtenMetricView(caller, prepared.source, record));
};
