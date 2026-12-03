import { RelationParamsSchema, RenameRelationSchema } from "../schemas.js";
import { withTransaction } from "../../../../../../utils/transaction.js";
import { relationView } from "../../../../../../views/catalog.js";
import { callerOf } from "../../../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../utils/validateReq.js";
import {
  removeRelation,
  renameRelation,
} from "../../../../../../catalog/service.js";

export const patchRelation = async (req: Request, res: Response) => {
  const { sourceId, relationId } = validateParams(RelationParamsSchema, req);
  const { name } = validateBody(RenameRelationSchema, req);
  const { userId } = callerOf(req);
  const relation = await withTransaction((tx) =>
    renameRelation(tx, sourceId, relationId, name, userId)
  );
  res.status(200).json(relationView(relation));
};

export const deleteRelation = async (req: Request, res: Response) => {
  const { sourceId, relationId } = validateParams(RelationParamsSchema, req);
  const { userId } = callerOf(req);
  await withTransaction((tx) =>
    removeRelation(tx, sourceId, relationId, userId)
  );
  res.status(204).end();
};
