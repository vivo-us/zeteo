import { withTransaction } from "../../../../../utils/transaction.js";
import { prepareCreate } from "../../../../../measures/service.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { SourceParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../../../../utils/validateReq.js";
import {
  createMetric,
  listMetrics,
  writtenMetricView,
} from "../../../../../measures/metrics.js";
import {
  CreateMetricSchema,
  ListMetricsQuerySchema,
  metricsList,
} from "./schemas.js";

export const getMetrics = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const query = validateQuery(ListMetricsQuerySchema, req);
  const list = await listMetrics(callerOf(req), sourceId);
  res
    .status(200)
    .json(metricsList.memoryPage(req, query, list.items, (i) => i));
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
