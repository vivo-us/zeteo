import { createPrincipalLimit as create } from "../../../limits/service.js";
import { validateBody, validateQuery } from "../../../utils/validateReq.js";
import { principalStatuses } from "../../../grants/principalStatuses.js";
import { principalLimitView } from "../../../views/principalLimit.js";
import { withTransaction } from "../../../utils/transaction.js";
import { callerOf } from "../../../middleware/auth.js";
import type { Request, Response } from "express";
import { db } from "../../../utils/db/index.js";
import {
  CreatePrincipalLimitSchema,
  ListPrincipalLimitsQuerySchema,
  principalLimitsList,
} from "./schemas.js";

export const listPrincipalLimits = async (req: Request, res: Response) => {
  const query = validateQuery(ListPrincipalLimitsQuerySchema, req);
  const { rows, total } = await db.principalLimits.listPage(
    principalLimitsList.window(req, query),
    query.includeTotal
  );
  const page = principalLimitsList.page(req, query, rows, (row) => row, total);
  const statuses = await principalStatuses(page.data);
  res.status(200).json({
    ...page,
    data: page.data.map((row) =>
      principalLimitView(row, statuses.get(row.principalType, row.principalId))
    ),
  });
};

export const createPrincipalLimit = async (req: Request, res: Response) => {
  const body = validateBody(CreatePrincipalLimitSchema, req);
  const actorId = callerOf(req).userId;
  const row = await withTransaction((tx) =>
    create(
      tx,
      {
        principalType: body.principalType,
        principalId: body.principalId,
        queryConcurrency: body.queryConcurrency,
        exportConcurrency: body.exportConcurrency,
      },
      actorId
    )
  );
  const statuses = await principalStatuses([row]);
  res
    .status(201)
    .json(
      principalLimitView(row, statuses.get(row.principalType, row.principalId))
    );
};
