import type { SourceLocator } from "../../../middleware/uploadOwner.js";
import { idOrUndefined } from "../../../middleware/uploadOwner.js";
import { prisma } from "../../../utils/db/prisma.js";

/** A list's `filter[sourceId]`: an owner may list the grants of their own upload source. */
export const sourceOfListQuery: SourceLocator = async (req) =>
  idOrUndefined(req.query["filter[sourceId]"]);

/** The source of a new grant's `tableId`. */
export const sourceOfBodyTable: SourceLocator = async (req) => {
  const tableId = idOrUndefined(
    (req.body as { tableId?: unknown } | undefined)?.tableId
  );
  if (tableId === undefined) return undefined;
  const table = await prisma.sourceTable.findUnique({
    where: { id: tableId },
    select: { sourceId: true },
  });
  return table?.sourceId;
};
