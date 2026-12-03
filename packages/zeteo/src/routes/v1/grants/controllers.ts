import { validateBody, validateQuery } from "../../../utils/validateReq.js";
import { principalStatuses } from "../../../grants/principalStatuses.js";
import { GRANTS_WRITE } from "../../../definitions/tereoDeclaration.js";
import { createGrant as create } from "../../../grants/service.js";
import { GroupNotAllowedError } from "../../../utils/errors.js";
import { withTransaction } from "../../../utils/transaction.js";
import { hasPermission } from "../../../utils/permissions.js";
import type { RuleFilter } from "../../../row-rules/types.js";
import { groupsInReach } from "../../../sharing/shares.js";
import { ruleNamesFor } from "../../../row-rules/store.js";
import { callerOf } from "../../../middleware/auth.js";
import { grantView } from "../../../views/grant.js";
import type { Request, Response } from "express";
import { db } from "../../../utils/db/index.js";
import {
  accessOf,
  CreateGrantSchema,
  ListGrantsQuerySchema,
  grantsList,
} from "./schemas.js";

export const listGrants = async (req: Request, res: Response) => {
  const query = validateQuery(ListGrantsQuerySchema, req);
  const window = grantsList.window(req, query);
  const { rows, total } = await db.grants.listPage(window, query.includeTotal);
  const page = grantsList.page(req, query, rows, (row) => row, total);
  const [statuses, names] = await Promise.all([
    principalStatuses(page.data),
    ruleNamesFor(page.data.map((row) => row.rowRule as RuleFilter | null)),
  ]);
  res.status(200).json({
    ...page,
    data: page.data.map((row) =>
      grantView(row, statuses.get(row.principalType, row.principalId), names)
    ),
  });
};

export const createGrant = async (req: Request, res: Response) => {
  const body = validateBody(CreateGrantSchema, req);
  const caller = callerOf(req);
  // Past the route's check without `zeteo.grants.write`: the table's owner.
  const asOwner = !hasPermission(caller.permissions, GRANTS_WRITE);
  // Tereo is asked here, before the transaction.
  if (
    asOwner &&
    body.principalType === "group" &&
    !(await groupsInReach(caller, [body.principalId]))
  ) {
    throw new GroupNotAllowedError();
  }
  const row = await withTransaction((tx) =>
    create(
      tx,
      {
        principalType: body.principalType,
        principalId: body.principalId,
        tableId: body.tableId,
        ...accessOf(body),
      },
      { actorId: caller.userId, ...(asOwner && { owner: caller }) }
    )
  );
  const [statuses, names] = await Promise.all([
    principalStatuses([row]),
    ruleNamesFor([row.rowRule as RuleFilter | null]),
  ]);
  res
    .status(201)
    .json(
      grantView(row, statuses.get(row.principalType, row.principalId), names)
    );
};
