import { callerOf } from "../../../../../../../middleware/auth.js";
import { insertRows } from "../../../../../../../managed/rows.js";
import { InsertRowsSchema, RowsParamsSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../../utils/validateReq.js";

/** Inserts `{ row }` or `{ rows }`; answers the same shape, as stored. */
export const postRows = async (req: Request, res: Response) => {
  const { sourceId, tableId } = validateParams(RowsParamsSchema, req);
  const body = validateBody(InsertRowsSchema, req);
  const caller = callerOf(req);
  if ("row" in body) {
    const [row] = await insertRows(caller, sourceId, tableId, [body.row]);
    res.status(201).json({ row });
    return;
  }
  const rows = await insertRows(caller, sourceId, tableId, body.rows);
  res.status(201).json({ rows });
};
