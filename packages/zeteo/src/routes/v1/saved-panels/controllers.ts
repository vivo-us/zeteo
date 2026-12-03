import { validateBody, validateQuery } from "../../../utils/validateReq.js";
import { SCOPE_ALL_FILTERS } from "../../../saved-panels/list.js";
import { withTransaction } from "../../../utils/transaction.js";
import { ValidationError } from "../../../utils/errors.js";
import { callerOf } from "../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  prepareCreateSavedPanel,
  listSavedPanels as list,
} from "../../../saved-panels/service.js";
import {
  CreateSavedPanelSchema,
  ListSavedPanelsQuerySchema,
} from "./schemas.js";

export const listSavedPanels = async (req: Request, res: Response) => {
  const query = validateQuery(ListSavedPanelsQuerySchema, req);
  const used = SCOPE_ALL_FILTERS.filter((field) =>
    Object.keys(req.query).some((key) => key.startsWith(`filter[${field}`))
  );
  if (query.scope !== "all" && used.length > 0) {
    throw new ValidationError(
      `The filters ${used.join(", ")} apply to scope=all only`
    );
  }
  res.status(200).json(await list(callerOf(req), query, req));
};

export const createSavedPanel = async (req: Request, res: Response) => {
  const body = validateBody(CreateSavedPanelSchema, req);
  const op = await prepareCreateSavedPanel(callerOf(req), {
    name: body.name,
    description: body.description,
    savedQueryId: body.savedQueryId,
    chart: body.chart,
    timeColumn: body.timeColumn,
  });
  res.status(201).json(await op.finish(await withTransaction(op.write)));
};
