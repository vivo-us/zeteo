import { validateBody, validateParams } from "../../../../utils/validateReq.js";
import { IdentityKeyParamsSchema, UpdateIdentityKeySchema } from "./schemas.js";
import { removeKey, updateKey } from "../../../../identity/service.js";
import { identityKeyView } from "../../../../views/identityKey.js";
import { withTransaction } from "../../../../utils/transaction.js";
import { callerOf } from "../../../../middleware/auth.js";
import { db } from "../../../../utils/db/index.js";
import type { Request, Response } from "express";

export const updateIdentityKey = async (req: Request, res: Response) => {
  const { keyId } = validateParams(IdentityKeyParamsSchema, req);
  const body = validateBody(UpdateIdentityKeySchema, req);
  const actorId = callerOf(req).userId;
  const row = await withTransaction((tx) =>
    updateKey(tx, keyId, body, actorId)
  );
  const valueCount = await db.identity.countValues(keyId);
  res.status(200).json(identityKeyView(row, valueCount));
};

export const deleteIdentityKey = async (req: Request, res: Response) => {
  const { keyId } = validateParams(IdentityKeyParamsSchema, req);
  const actorId = callerOf(req).userId;
  await withTransaction((tx) => removeKey(tx, keyId, actorId));
  res.status(204).end();
};
