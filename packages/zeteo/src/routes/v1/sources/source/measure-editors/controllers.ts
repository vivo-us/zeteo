import { withTransaction } from "../../../../../utils/transaction.js";
import { versionAs } from "../../../../../middleware/conditional.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { ReplaceEditorsSchema } from "./schemas.js";
import { SourceParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../../../../utils/validateReq.js";
import {
  listEditors,
  prepareEditorsReplacement,
  replaceEditors,
} from "../../../../../measures/service.js";
import {
  EditorsQuerySchema,
  editorsList,
} from "../../../../../sharing/list.js";

export const getEditors = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const query = validateQuery(EditorsQuerySchema, req);
  const editors = await listEditors(callerOf(req), sourceId);
  // The `PUT`'s `If-Match` names the whole list, whichever page was read.
  versionAs(res, editors);
  res.status(200).json(editorsList.memoryPage(req, query, editors, (e) => e));
};

export const putEditors = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const { principals } = validateBody(ReplaceEditorsSchema, req);
  const caller = callerOf(req);
  const prepared = await prepareEditorsReplacement(
    caller,
    sourceId,
    principals
  );
  await withTransaction((tx) =>
    replaceEditors(tx, caller, prepared, principals)
  );
  res.status(200).json({ data: await listEditors(caller, sourceId) });
};
