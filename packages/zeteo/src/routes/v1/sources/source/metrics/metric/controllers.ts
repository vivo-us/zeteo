import { withTransaction } from "../../../../../../utils/transaction.js";
import { MetricParamsSchema, UpdateMetricSchema } from "./schemas.js";
import { prepareChange } from "../../../../../../measures/service.js";
import { callerOf } from "../../../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../utils/validateReq.js";
import {
  deleteMetric as remove,
  getMetric as get,
  updateMetric,
  writtenMetricView,
} from "../../../../../../measures/metrics.js";

export const getMetric = async (req: Request, res: Response) => {
  const { sourceId, metricId } = validateParams(MetricParamsSchema, req);
  res.status(200).json(await get(callerOf(req), sourceId, metricId));
};

export const patchMetric = async (req: Request, res: Response) => {
  const { sourceId, metricId } = validateParams(MetricParamsSchema, req);
  const body = validateBody(UpdateMetricSchema, req);
  const caller = callerOf(req);
  const prepared = await prepareChange(caller, sourceId);
  const record = await withTransaction((tx) =>
    updateMetric(tx, caller, prepared, metricId, body)
  );
  res
    .status(200)
    .json(await writtenMetricView(caller, prepared.source, record));
};

export const deleteMetric = async (req: Request, res: Response) => {
  const { sourceId, metricId } = validateParams(MetricParamsSchema, req);
  const caller = callerOf(req);
  const prepared = await prepareChange(caller, sourceId);
  await withTransaction((tx) => remove(tx, caller, prepared, metricId));
  res.status(204).end();
};
