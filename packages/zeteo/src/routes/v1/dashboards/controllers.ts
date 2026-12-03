import { CreateDashboardSchema, ListDashboardsQuerySchema } from "./schemas.js";
import { validateBody, validateQuery } from "../../../utils/validateReq.js";
import { ValidationError } from "../../../utils/errors.js";
import { callerOf } from "../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  createDashboard as create,
  listDashboards as list,
} from "../../../dashboards/service.js";

export const listDashboards = async (req: Request, res: Response) => {
  const query = validateQuery(ListDashboardsQuerySchema, req);
  if (
    query.scope !== "all" &&
    Object.keys(req.query).some((key) => key.startsWith("filter[ownerId"))
  ) {
    throw new ValidationError("The filter ownerId applies to scope=all only");
  }
  res.status(200).json(await list(callerOf(req), query, req));
};

export const createDashboard = async (req: Request, res: Response) => {
  const body = validateBody(CreateDashboardSchema, req);
  res.status(201).json(await create(callerOf(req), body));
};
