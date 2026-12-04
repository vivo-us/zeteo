import { logger } from "../utils/logger.js";
import { existsSync } from "fs";
import env from "../env.js";
import path from "path";

let enabled: boolean | undefined;

/**
 * Whether the admin UI is served: UI_CLIENT_ID is set and the build exists.
 * Decided once, with one log line.
 */
export const uiEnabled = (): boolean => {
  if (enabled === undefined) {
    const reason = !env.UI_CLIENT_ID
      ? "no UI_CLIENT_ID"
      : !existsSync(path.join(env.UI_DIST_PATH, "index.html"))
        ? "no build"
        : null;
    enabled = reason === null;
    if (reason === null) logger.info("admin UI served");
    else logger.info({ reason }, "admin UI not served");
  }
  return enabled;
};
