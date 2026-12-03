import { createKey, listKeys, valueCounts } from "../../../identity/service.js";
import { validateBody, validateQuery } from "../../../utils/validateReq.js";
import { GRANTS_READ } from "../../../definitions/tereoDeclaration.js";
import { withTransaction } from "../../../utils/transaction.js";
import { hasPermission } from "../../../utils/permissions.js";
import { callerOf } from "../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  identityKeyNameView,
  identityKeyView,
} from "../../../views/identityKey.js";
import {
  CreateIdentityKeySchema,
  identityKeysList,
  ListIdentityKeysQuerySchema,
} from "./schemas.js";

export const listIdentityKeys = async (req: Request, res: Response) => {
  const query = validateQuery(ListIdentityKeysQuerySchema, req);
  const { rows, total } = await listKeys(
    identityKeysList.window(req, query),
    query.includeTotal
  );
  const page = identityKeysList.page(req, query, rows, (row) => row, total);
  const counts = await valueCounts(page.data.map((row) => row.id));
  const full = hasPermission(callerOf(req).permissions, GRANTS_READ);
  res.status(200).json({
    ...page,
    data: page.data.map((row) =>
      full
        ? identityKeyView(row, counts.get(row.id) ?? 0)
        : identityKeyNameView(row)
    ),
  });
};

export const createIdentityKey = async (req: Request, res: Response) => {
  const body = validateBody(CreateIdentityKeySchema, req);
  const actorId = callerOf(req).userId;
  const row = await withTransaction((tx) => createKey(tx, body, actorId));
  res.status(201).json(identityKeyView(row, 0));
};
