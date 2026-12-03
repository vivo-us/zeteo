import { validateBody, validateQuery } from "../../../utils/validateReq.js";
import { presentSource, presentSources } from "../../../sources/present.js";
import { mayActAsOwner, lacking } from "../../../uploads/ownership.js";
import { withTransaction } from "../../../utils/transaction.js";
import {
  createSource as create,
  prepareCreateSource,
} from "../../../sources/service.js";
import { refreshAfterChange } from "../../../catalog/refresh.js";
import { hasPermission } from "../../../utils/permissions.js";
import { callerOf } from "../../../middleware/auth.js";
import type { Request, Response } from "express";
import { db } from "../../../utils/db/index.js";
import {
  DATA_READ,
  UPLOADS_WRITE,
  SOURCES_READ,
  SOURCES_WRITE,
} from "../../../definitions/tereoDeclaration.js";
import {
  assertUploadsOn,
  createUploadSource,
} from "../../../uploads/service.js";
import {
  CreateSourceSchema,
  CreateUploadSourceSchema,
  ListSourcesQuerySchema,
  sourcesList,
} from "./schemas.js";

/**
 * Every source for `zeteo.sources.read`; with `mine=true`, also an owner
 * holding `zeteo.uploads.write` (and `zeteo.data.read`), who sees only
 * their own.
 */
export const listSources = async (req: Request, res: Response) => {
  const parsed = validateQuery(ListSourcesQuerySchema, req);
  const caller = callerOf(req);
  if (
    !hasPermission(caller.permissions, SOURCES_READ) &&
    !(parsed.mine && mayActAsOwner(caller))
  ) {
    throw lacking(SOURCES_READ);
  }
  const query = {
    ...parsed,
    filterWhere: {
      AND: [
        parsed.filterWhere,
        ...(parsed.mine ? [{ ownerId: caller.userId }] : []),
        ...(parsed.includeArchived ? [] : [{ archivedAt: null }]),
      ],
    },
  };
  const { rows, total } = await db.sources.listPage(
    sourcesList.window(req, query),
    query.includeTotal
  );
  const page = sourcesList.page(req, query, rows, (row) => row, total);
  res.status(200).json({ ...page, data: await presentSources(page.data) });
};

/** Whether a create body names an upload source rather than a database source. */
const isUploadBody = (body: unknown): boolean =>
  typeof body === "object" &&
  body !== null &&
  (body as { type?: unknown }).type === "upload";

/**
 * A database source for `zeteo.sources.write`; an upload source (`type:
 * "upload"`, from the caller's staging) for `zeteo.uploads.write` with
 * `zeteo.data.read`.
 */
export const createSource = async (req: Request, res: Response) => {
  const caller = callerOf(req);
  if (isUploadBody(req.body)) {
    assertUploadsOn();
    for (const permission of [DATA_READ, UPLOADS_WRITE]) {
      if (!hasPermission(caller.permissions, permission)) {
        throw lacking(permission);
      }
    }
    const input = validateBody(CreateUploadSourceSchema, req);
    res.status(201).json(await createUploadSource(caller, input));
    return;
  }
  if (!hasPermission(caller.permissions, SOURCES_WRITE)) {
    throw lacking(SOURCES_WRITE);
  }
  const body = validateBody(CreateSourceSchema, req);
  const prepared = await prepareCreateSource(body);
  const created = await withTransaction((tx) =>
    create(tx, prepared, body, caller.userId)
  );
  await refreshAfterChange(created.id, caller.userId);
  const row = (await db.sources.findById(created.id)) ?? created;
  res.status(201).json(await presentSource(row));
};
