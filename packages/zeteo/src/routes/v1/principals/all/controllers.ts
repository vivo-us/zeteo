import { directorySnapshot } from "../../../../principals/directory.js";
import { validateQuery } from "../../../../utils/validateReq.js";
import { directoryPage } from "../../../../principals/page.js";
import { PrincipalsQuerySchema } from "./schemas.js";
import type { Request, Response } from "express";

/** Every user and group, for an admin's filters, a page at a time. */
export const listAllPrincipalsHandler = async (req: Request, res: Response) => {
  const query = validateQuery(PrincipalsQuerySchema, req);
  const { principals } = await directorySnapshot();
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(directoryPage(req, query, principals));
};
