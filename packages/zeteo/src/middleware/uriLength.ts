import type { NextFunction, Request, Response } from "express";
import { UriTooLongError } from "../utils/errors.js";

// Bytes of the request path as sent, percent-encoding included. The longest
// path a route accepts holds a few ids and slugs, far inside this.
export const MAX_PATH_BYTES = 4 * 1024;

// Bytes of the query string as sent, without the `?`. Node's own limit on the
// whole request head (16 KiB) answers 431 above that, so this keeps the answer
// in zeteo's error body for what a client can still send.
export const MAX_QUERY_BYTES = 8 * 1024;

/**
 * Refuses an over-long path or query string with `414 uri_too_long`, in the
 * error body's shape, before any later middleware or route reads it.
 */
export const uriLength = (req: Request, _res: Response, next: NextFunction) => {
  const url = req.url;
  const queryAt = url.indexOf("?");
  const pathBytes = Buffer.byteLength(
    queryAt === -1 ? url : url.slice(0, queryAt)
  );
  const queryBytes =
    queryAt === -1 ? 0 : Buffer.byteLength(url.slice(queryAt + 1));
  if (pathBytes <= MAX_PATH_BYTES && queryBytes <= MAX_QUERY_BYTES) {
    next();
    return;
  }
  next(new UriTooLongError());
};
