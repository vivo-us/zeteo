import { withEtag, ifMatch } from "../../../../middleware/conditional.js";
import { deleteGrant, getGrant, replaceGrant } from "./controllers.js";
import { allowOwnerOr } from "../../../../middleware/uploadOwner.js";
import { ruleJson } from "../../../../middleware/ruleJson.js";
import { sourceOfGrant } from "./middleware.js";
import { Router } from "express";
import {
  GRANTS_READ,
  GRANTS_WRITE,
} from "../../../../definitions/tereoDeclaration.js";

const grantRouter = Router({ mergeParams: true });

// A grant may carry a row rule: its numbers are checked as written.
const json64k = ruleJson("64kb");

// An upload source's owner may read, change and remove grants on its tables.
grantRouter.get(
  "/",
  allowOwnerOr(GRANTS_READ, sourceOfGrant),
  withEtag,
  getGrant
);
grantRouter.put(
  "/",
  allowOwnerOr(GRANTS_WRITE, sourceOfGrant),
  json64k,
  ifMatch(getGrant),
  replaceGrant
);
grantRouter.delete(
  "/",
  allowOwnerOr(GRANTS_WRITE, sourceOfGrant),
  ifMatch(getGrant),
  deleteGrant
);

export default grantRouter;
