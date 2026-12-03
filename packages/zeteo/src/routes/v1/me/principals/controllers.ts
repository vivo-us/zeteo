import { searchPrincipals } from "../../../../principals/directory.js";
import { PrincipalsQuerySchema } from "../../principals/schemas.js";
import { validateQuery } from "../../../../utils/validateReq.js";
import { callerOf } from "../../../../middleware/auth.js";
import type { Request, Response } from "express";
import {
  SEARCH_DEPTH,
  pageOf,
  searchTermsOf,
} from "../../../../principals/page.js";

/** The people search for sharing: users, and groups that are global or the caller's organization's. */
export const searchMyPrincipals = async (req: Request, res: Response) => {
  const query = validateQuery(PrincipalsQuerySchema, req);
  const { type, name } = searchTermsOf(query.filterWhere);
  const matches = await searchPrincipals(type, name, SEARCH_DEPTH, {
    organizationId: callerOf(req).organizationId,
  });
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(pageOf(req, query, matches));
};
