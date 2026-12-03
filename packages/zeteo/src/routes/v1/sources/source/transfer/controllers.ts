import { withTransaction } from "../../../../../utils/transaction.js";
import { presentSourceById } from "../../../../../sources/present.js";
import { callerOf } from "../../../../../middleware/auth.js";
import { TransferSourceSchema } from "./schemas.js";
import { SourceParamsSchema } from "../schemas.js";
import type { Request, Response } from "express";
import {
  validateBody,
  validateParams,
} from "../../../../../utils/validateReq.js";
import {
  prepareTransfer,
  transferUploadSource,
} from "../../../../../uploads/service.js";

/** An upload source only: hands it to another user. */
export const transferSource = async (req: Request, res: Response) => {
  const { sourceId } = validateParams(SourceParamsSchema, req);
  const body = validateBody(TransferSourceSchema, req);
  const caller = callerOf(req);
  await prepareTransfer(caller, sourceId, body.userId);
  await withTransaction((tx) =>
    transferUploadSource(tx, caller, sourceId, {
      userId: body.userId,
      keepAccess: body.keepAccess,
    })
  );
  res.status(200).json(await presentSourceById(sourceId));
};
