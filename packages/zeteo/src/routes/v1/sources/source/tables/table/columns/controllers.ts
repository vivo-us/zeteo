import { addManagedColumn } from "../../../../../../../managed/service.js";
import { columnView } from "../../../../../../../views/catalog.js";
import { callerOf } from "../../../../../../../middleware/auth.js";
import { TableParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import { AddColumnSchema } from "./schemas.js";
import {
  validateBody,
  validateParams,
} from "../../../../../../../utils/validateReq.js";

/** A managed table only: adds a column. */
export const addColumn = async (req: Request, res: Response) => {
  const { sourceId, tableId } = validateParams(TableParamsSchema, req);
  const def = validateBody(AddColumnSchema, req);
  const caller = callerOf(req);
  const column = await addManagedColumn(
    { actorId: caller.userId, caller },
    sourceId,
    tableId,
    def
  );
  res.status(201).json(columnView(column));
};
