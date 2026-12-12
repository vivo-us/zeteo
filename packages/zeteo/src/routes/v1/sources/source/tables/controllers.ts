import { tableDetailView, tableView } from "../../../../../views/catalog.js";
import { createManagedTable } from "../../../../../managed/service.js";
import { addTables as add } from "../../../../../uploads/service.js";
import { NotFoundError } from "../../../../../utils/errors.js";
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
  AddTablesSchema,
  CreateManagedTableSchema,
  ListTablesQuerySchema,
  tablesList,
} from "./schemas.js";

export const listTables = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const parsed = validateQuery(ListTablesQuerySchema, req);
  if (!(await db.sources.findById(sourceId))) {
    throw new NotFoundError("Source not found");
  }
  const query = {
    ...parsed,
    filterWhere: {
      AND: [
        parsed.filterWhere,
        { sourceId },
        ...(parsed.includeMissing ? [] : [{ missingSince: null }]),
      ],
    },
  };
  const { rows, total } = await db.catalog.listTablesPage(
    tablesList.window(req, query),
    query.includeTotal
  );
  res.status(200).json(tablesList.page(req, query, rows, tableView, total));
};

/**
 * An upload source only: adds the staging's tables, or, with `kind:
 * "managed"`, creates a managed table from a definition (answering with the
 * table, not the source).
 */
export const addTables = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  if ((req.body as { kind?: unknown } | undefined)?.kind === "managed") {
    const def = validateBody(CreateManagedTableSchema, req);
    const caller = callerOf(req);
    const table = await createManagedTable(
      { actorId: caller.userId, caller },
      sourceId,
      def
    );
    res.status(201).json(tableDetailView(table, table.columns, []));
    return;
  }
  const body = validateBody(AddTablesSchema, req);
  res.status(201).json(await add(callerOf(req), sourceId, body));
};
