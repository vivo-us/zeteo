import { NotFoundError } from "../../../utils/errors.js";
import type { Request, Response } from "express";
import env from "../../../env.js";

/**
 * The browser's runtime settings, public by design: where tereo is, which
 * login client the UI signs in with, and whether Uploads are on
 * (UPLOADS_READER_URL is set; never its value). Answers whenever
 * UI_CLIENT_ID is set, even with no build.
 */
export const getUiConfig = (_req: Request, res: Response) => {
  if (!env.UI_CLIENT_ID || !env.UI_TEREO_URL) {
    throw new NotFoundError("Not found");
  }
  res.set("Cache-Control", "no-cache").json({
    tereoUrl: env.UI_TEREO_URL,
    clientId: env.UI_CLIENT_ID,
    uploads: !!env.UPLOADS_READER_URL,
  });
};
