import { addValues, listValues } from "../../../../../identity/service.js";
import { identityValueView } from "../../../../../views/identityKey.js";
import { withTransaction } from "../../../../../utils/transaction.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { IdentityKeyParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../../../../utils/validateReq.js";
import {
  AddIdentityValuesSchema,
  identityValuesList,
  ListIdentityValuesQuerySchema,
} from "./schemas.js";

export const listIdentityValues = async (req: Request, res: Response) => {
  const { keyId } = validateParams(IdentityKeyParamsSchema, req);
  const query = validateQuery(ListIdentityValuesQuerySchema, req);
  const { rows, total } = await listValues(
    keyId,
    identityValuesList.window(req, query),
    query.includeTotal
  );
  const page = identityValuesList.page(
    req,
    query,
    rows,
    identityValueView,
    total
  );
  res.status(200).json(page);
};

export const addIdentityValues = async (req: Request, res: Response) => {
  const { keyId } = validateParams(IdentityKeyParamsSchema, req);
  const body = validateBody(AddIdentityValuesSchema, req);
  const actorId = callerOf(req).userId;
  const { rows, nearDuplicates } = await withTransaction((tx) =>
    addValues(
      tx,
      keyId,
      body.values.map((v) => ({ userId: v.userId, value: v.value })),
      actorId
    )
  );
  res.status(201).json({
    data: rows.map(identityValueView),
    // An admin-only route: naming the other user is theirs to see.
    warnings: nearDuplicates.map((d) => ({
      code: "near_duplicate",
      value: d.value,
      userId: d.userId,
    })),
  });
};
