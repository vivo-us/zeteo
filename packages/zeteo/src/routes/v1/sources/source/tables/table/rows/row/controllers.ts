import { callerOf } from "../../../../../../../../middleware/auth.js";
import { expectedVersionOf, sendRowVersion } from "../middleware.js";
import { PatchRowSchema, RowParamsSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../../../utils/validateReq.js";
import {
  deleteRow as remove,
  getRow as read,
  updateRow as update,
} from "../../../../../../../../managed/rows.js";

export const getRow = async (req: Request, res: Response) => {
  const { sourceId, tableId, key } = validateParams(RowParamsSchema, req);
  const { row, version } = await read(callerOf(req), sourceId, tableId, key);
  sendRowVersion(res, version);
  res.status(200).json(row);
};

export const patchRow = async (req: Request, res: Response) => {
  const { sourceId, tableId, key } = validateParams(RowParamsSchema, req);
  const patch = validateBody(PatchRowSchema, req);
  const { row, version } = await update(
    callerOf(req),
    sourceId,
    tableId,
    key,
    patch,
    expectedVersionOf(res)
  );
  sendRowVersion(res, version);
  res.status(200).json(row);
};

export const deleteRow = async (req: Request, res: Response) => {
  const { sourceId, tableId, key } = validateParams(RowParamsSchema, req);
  await remove(callerOf(req), sourceId, tableId, key, expectedVersionOf(res));
  res.status(204).end();
};
