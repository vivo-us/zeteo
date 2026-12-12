import { managedColumnChangeSchema } from "../../../../../../../../managed/schema.js";
import { isManagedTable } from "../../../../../../../../uploads/origin.js";
import { changeColumn } from "../../../../../../../../uploads/service.js";
import { callerOf } from "../../../../../../../../middleware/auth.js";
import { ColumnParamsSchema, UpdateColumnSchema } from "./schemas.js";
import { columnView } from "../../../../../../../../views/catalog.js";
import { db } from "../../../../../../../../utils/db/index.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../../../utils/validateReq.js";
import {
  changeManagedColumn,
  dropManagedColumn,
} from "../../../../../../../../managed/service.js";

/**
 * An upload table's column: `name`, `type`, `description`. A managed table's:
 * those and `nullable`, `unique`, `default`, `enum` and `enumRenames`, answering
 * with the column.
 */
export const updateColumn = async (req: Request, res: Response) => {
  const { sourceId, tableId, columnId } = validateParams(
    ColumnParamsSchema,
    req
  );
  const caller = callerOf(req);
  const found = await db.catalog.findTable(sourceId, tableId);
  if (found && isManagedTable(found)) {
    const change = validateBody(managedColumnChangeSchema, req);
    const { column } = await changeManagedColumn(
      { actorId: caller.userId, caller },
      sourceId,
      tableId,
      columnId,
      change
    );
    res.status(200).json(columnView(column));
    return;
  }
  const body = validateBody(UpdateColumnSchema, req);
  res
    .status(200)
    .json(await changeColumn(caller, sourceId, tableId, columnId, body));
};

/** A managed table only: drops the column; its catalogue row is marked missing. */
export const deleteColumn = async (req: Request, res: Response) => {
  const { sourceId, tableId, columnId } = validateParams(
    ColumnParamsSchema,
    req
  );
  const caller = callerOf(req);
  await dropManagedColumn(
    { actorId: caller.userId, caller },
    sourceId,
    tableId,
    columnId
  );
  res.status(204).end();
};
