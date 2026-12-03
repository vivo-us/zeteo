import type { SourceLocator } from "../../../../middleware/uploadOwner.js";
import { idOrUndefined } from "../../../../middleware/uploadOwner.js";
import { db } from "../../../../utils/db/index.js";

/** The source of the grant's table. */
export const sourceOfGrant: SourceLocator = async (req) => {
  const grantId = idOrUndefined(req.params.grantId);
  if (grantId === undefined) return undefined;
  return (await db.grants.findSourceIdOf(grantId)) ?? undefined;
};
