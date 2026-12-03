import type { QueryRun } from "../../../../prisma/generated/client/index.js";
import { validateQuery } from "../../../utils/validateReq.js";
import { ListRunsQuerySchema, runsList } from "./schemas.js";
import type { Request, Response } from "express";
import { db } from "../../../utils/db/index.js";
import { runView } from "../../../views/run.js";

/** A page of runs as the response body, each run of a saved query given the name `names` has for it. */
export const runsPage = (
  page: { data: QueryRun[] },
  names: Map<string, string>
) => ({
  ...page,
  data: page.data.map((row) => {
    const name =
      row.savedQueryId === null ? undefined : names.get(row.savedQueryId);
    return runView(
      row,
      name === undefined ? undefined : { id: row.savedQueryId!, name }
    );
  }),
});

/** The ids of the saved queries the page's runs belong to. */
export const savedQueryIdsOf = (rows: QueryRun[]): string[] => [
  ...new Set(rows.flatMap((r) => (r.savedQueryId ? [r.savedQueryId] : []))),
];

export const listRuns = async (req: Request, res: Response) => {
  const query = validateQuery(ListRunsQuerySchema, req);
  const rows = await db.queryRuns.listPage(runsList.window(req, query));
  const page = runsList.page(req, query, rows, (row) => row);
  const names = await db.savedQueries.namesOf(savedQueryIdsOf(page.data));
  res.status(200).json(runsPage(page, names));
};
