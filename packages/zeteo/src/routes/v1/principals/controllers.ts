import { searchPrincipals } from "../../../principals/directory.js";
import { validateQuery } from "../../../utils/validateReq.js";
import { PrincipalsQuerySchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  SEARCH_DEPTH,
  pageOf,
  searchTermsOf,
} from "../../../principals/page.js";

export const searchPrincipalsHandler = async (req: Request, res: Response) => {
  const query = validateQuery(PrincipalsQuerySchema, req);
  const { type, name } = searchTermsOf(query.filterWhere);
  const matches = await searchPrincipals(type, name, SEARCH_DEPTH);
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(pageOf(req, query, matches));
};
