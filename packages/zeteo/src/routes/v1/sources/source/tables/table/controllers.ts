import { NotAManagedTableError } from "../../../../../../managed/errors.js";
import { changeManagedTable } from "../../../../../../managed/service.js";
import { withTransaction } from "../../../../../../utils/transaction.js";
import { tableDetailView } from "../../../../../../views/catalog.js";
import { isManagedTable } from "../../../../../../uploads/origin.js";
import { describeTable } from "../../../../../../catalog/service.js";
import { mergedDetail } from "../../../../../../uploads/merged.js";
import { NotFoundError } from "../../../../../../utils/errors.js";
import { callerOf } from "../../../../../../middleware/auth.js";
import { db } from "../../../../../../utils/db/index.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../../utils/validateReq.js";
import {
  removeTable as remove,
  reuploadTable as reupload,
} from "../../../../../../uploads/service.js";
import {
  PatchTableSchema,
  ReuploadTableSchema,
  TableParamsSchema,
} from "./schemas.js";

export const getTable = async (req: Request, res: Response) => {
  const { sourceId, tableId } = validateParams(TableParamsSchema, req);
  const table = await db.catalog.findTable(sourceId, tableId);
  if (!table) throw new NotFoundError("Table not found");
  const [columns, relations] = await Promise.all([
    db.catalog.listColumns(tableId),
    db.catalog.listRelationsFrom(tableId),
  ]);
  const merged = await mergedDetail(sourceId, tableId);
  res.status(200).json({
    ...tableDetailView(table, columns, relations),
    ...(merged && { merged }),
  });
};

/**
 * A description of the table and its columns, for any source; and, for a
 * managed table only, its `name` and `primaryKey`.
 */
export const patchTable = async (req: Request, res: Response) => {
  const { sourceId, tableId } = validateParams(TableParamsSchema, req);
  const body = validateBody(PatchTableSchema, req);
  const caller = callerOf(req);
  const { userId } = caller;
  const found = await db.catalog.findTable(sourceId, tableId);
  const managed = found !== null && isManagedTable(found);
  if (body.name !== undefined || body.primaryKey !== undefined) {
    if (found && !managed) throw new NotAManagedTableError();
  }
  if (managed) {
    const { name, primaryKey, ...described } = body;
    if (described.columns) {
      await withTransaction((tx) =>
        describeTable(
          tx,
          sourceId,
          tableId,
          { columns: described.columns },
          userId
        )
      );
    }
    const table = await changeManagedTable(
      { actorId: userId, caller },
      sourceId,
      tableId,
      {
        name,
        primaryKey,
        description: described.description,
      }
    );
    res
      .status(200)
      .json(
        tableDetailView(
          table,
          table.columns,
          await db.catalog.listRelationsFrom(tableId)
        )
      );
    return;
  }
  const { table, columns, relations } = await withTransaction((tx) =>
    describeTable(tx, sourceId, tableId, body, userId)
  );
  res.status(200).json(tableDetailView(table, columns, relations));
};

/** An upload source only: replaces the table's data from a staging. */
export const reuploadTable = async (req: Request, res: Response) => {
  const { sourceId, tableId } = validateParams(TableParamsSchema, req);
  const body = validateBody(ReuploadTableSchema, req);
  res.status(200).json(await reupload(callerOf(req), sourceId, tableId, body));
};

/** An upload source only: drops the table and marks it missing. */
export const removeTable = async (req: Request, res: Response) => {
  const { sourceId, tableId } = validateParams(TableParamsSchema, req);
  await remove(callerOf(req), sourceId, tableId);
  res.status(204).end();
};
