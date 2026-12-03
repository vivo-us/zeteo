import { directorySnapshot } from "../../../../../principals/directory.js";
import { PrincipalsQuerySchema } from "../../../principals/schemas.js";
import { validateQuery } from "../../../../../utils/validateReq.js";
import { directoryPage } from "../../../../../principals/page.js";
import { callerOf } from "../../../../../middleware/auth.js";
import type { Request, Response } from "express";

/** Everyone the caller may share with: human users, and groups that are global or the caller's organization's. */
export const listAllMyPrincipals = async (req: Request, res: Response) => {
  const query = validateQuery(PrincipalsQuerySchema, req);
  const { principals } = await directorySnapshot({
    organizationId: callerOf(req).organizationId,
  });
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(directoryPage(req, query, principals));
};
