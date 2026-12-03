import { SAVED_QUERIES_READ } from "../../../../definitions/tereoDeclaration.js";
import { runsPage, savedQueryIdsOf } from "../../runs/controllers.js";
import { validateQuery } from "../../../../utils/validateReq.js";
import { hasPermission } from "../../../../utils/permissions.js";
import { ListMyRunsQuerySchema, myRunsList } from "./schemas.js";
import { groupIdsOf } from "../../../../grants/principals.js";
import { WITHHELD_QUERY } from "../../../../engine/record.js";
import { callerOf } from "../../../../middleware/auth.js";
import { db } from "../../../../utils/db/index.js";
import type { Request, Response } from "express";

export const listMyRuns = async (req: Request, res: Response) => {
  const caller = callerOf(req);
  const parsed = validateQuery(ListMyRunsQuerySchema, req);
  // Only ever the caller's own runs, so naming any id reveals nothing.
  const query = {
    ...parsed,
    filterWhere: { AND: [parsed.filterWhere, { userId: caller.userId }] },
  };
  const rows = await db.queryRuns.listPage(myRunsList.window(req, query));
  const page = myRunsList.page(req, query, rows, (row) => row);
  // A saved query is named only while the caller owns it or it is shared with them.
  const ids = savedQueryIdsOf(page.data);
  const names =
    ids.length === 0
      ? new Map<string, string>()
      : await db.savedQueries.namesVisibleTo(
          ids,
          caller.userId,
          await groupIdsOf(caller)
        );
  // The JSON of a saved query is shown only while the caller could open it:
  // running a panel of someone else's dashboard does not hand it over.
  const canOpen = hasPermission(caller.permissions, SAVED_QUERIES_READ)
    ? new Set(ids)
    : await db.savedQueries.openableAmong(
        ids,
        caller.userId,
        await groupIdsOf(caller),
        caller.organizationId
      );
  const shown = page.data.map((row) =>
    row.savedQueryId !== null && !canOpen.has(row.savedQueryId)
      ? { ...row, query: WITHHELD_QUERY }
      : row
  );
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(runsPage({ ...page, data: shown }, names));
};
