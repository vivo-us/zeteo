import { validateBody, validateQuery } from "../../../utils/validateReq.js";
import { SCOPE_ALL_FILTERS } from "../../../saved-queries/list.js";
import { withTransaction } from "../../../utils/transaction.js";
import { ValidationError } from "../../../utils/errors.js";
import { callerOf } from "../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  prepareCreateSavedQuery,
  listSavedQueries as list,
} from "../../../saved-queries/service.js";
import {
  CreateSavedQuerySchema,
  ListSavedQueriesQuerySchema,
} from "./schemas.js";

export const listSavedQueries = async (req: Request, res: Response) => {
  const query = validateQuery(ListSavedQueriesQuerySchema, req);
  const used = SCOPE_ALL_FILTERS.filter((field) =>
    Object.keys(req.query).some((key) => key.startsWith(`filter[${field}`))
  );
  if (query.scope !== "all" && used.length > 0) {
    throw new ValidationError(
      `The filters ${used.join(", ")} apply to scope=all only`
    );
  }
  res.status(200).json(
    await list(callerOf(req), query, req, {
      filteredBySource: used.includes("sourceId"),
    })
  );
};

export const createSavedQuery = async (req: Request, res: Response) => {
  const body = validateBody(CreateSavedQuerySchema, req);
  const op = await prepareCreateSavedQuery(callerOf(req), body);
  res.status(201).json(await op.finish(await withTransaction(op.write)));
};
