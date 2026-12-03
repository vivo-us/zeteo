import { declareRelation as declare } from "../../../../../catalog/service.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { NotFoundError } from "../../../../../utils/errors.js";
import { relationView } from "../../../../../views/catalog.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { db } from "../../../../../utils/db/index.js";
import { SourceParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../../../../utils/validateReq.js";
import {
  DeclareRelationSchema,
  ListRelationsQuerySchema,
  relationsList,
} from "./schemas.js";

export const listRelations = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const parsed = validateQuery(ListRelationsQuerySchema, req);
  if (!(await db.sources.findById(sourceId))) {
    throw new NotFoundError("Source not found");
  }
  const query = {
    ...parsed,
    filterWhere: { AND: [parsed.filterWhere, { sourceId }] },
  };
  const { rows, total } = await db.catalog.listRelationsPage(
    relationsList.window(req, query),
    query.includeTotal
  );
  res
    .status(200)
    .json(relationsList.page(req, query, rows, relationView, total));
};

export const declareRelation = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const body = validateBody(DeclareRelationSchema, req);
  const { userId } = callerOf(req);
  const relation = await withTransaction((tx) =>
    declare(
      tx,
      sourceId,
      {
        name: body.name,
        fromTableId: body.fromTableId,
        fromColumns: body.fromColumns,
        toTableId: body.toTableId,
        toColumns: body.toColumns,
        toMany: body.toMany,
      },
      userId
    )
  );
  res.status(201).json(relationView(relation));
};
