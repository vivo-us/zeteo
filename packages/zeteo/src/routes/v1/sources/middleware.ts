import { requireAnyPermission } from "../../../middleware/auth.js";
import { asGuard } from "../../../middleware/guards.js";
import {
  UPLOADS_WRITE,
  SOURCES_READ,
  SOURCES_WRITE,
  DATA_READ,
} from "../../../definitions/tereoDeclaration.js";

/**
 * Listing: an admin's `zeteo.sources.read`, or an owner's
 * `zeteo.uploads.write` (their own, with `owner_id=me`; the controller
 * decides). The guard names what the controller finally requires of an
 * owner: `zeteo.data.read` too.
 */
export const requireListing = asGuard(
  requireAnyPermission([SOURCES_READ, UPLOADS_WRITE]),
  [[SOURCES_READ], [UPLOADS_WRITE, DATA_READ]]
);

/**
 * Creating, before the body is read: `zeteo.sources.write` for a database
 * source, `zeteo.uploads.write` for an upload one (the controller
 * decides by the body's `type`, and asks an upload source's creator for
 * `zeteo.data.read` too, which the guard names).
 */
export const requireCreating = asGuard(
  requireAnyPermission([SOURCES_WRITE, UPLOADS_WRITE]),
  [[SOURCES_WRITE], [UPLOADS_WRITE, DATA_READ]]
);
