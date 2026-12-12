import { parseEntityTagList } from "../../../../../../../utils/etag.js";
import { mark } from "../../../../../../../middleware/conditional.js";
import type { RequestHandler, Response } from "express";

/**
 * A row's ETag is `"v<version>"`, its `version` column. The `version` in the
 * `UPDATE`'s or `DELETE`'s `WHERE` makes the If-Match check atomic, so rows
 * take no Redis lock as `ifMatch` does.
 */

const VERSION = "rowVersion";
const EXPECTED = "expectedVersion";

/** Makes the response's ETag the version of the row it carries. */
export const sendRowVersion = (res: Response, version: number): void => {
  res.locals[VERSION] = version;
};

/** The versions the request's If-Match accepts, or undefined for any (no header, or `*`). */
export const expectedVersionOf = (res: Response): number[] | undefined =>
  res.locals[EXPECTED] as number[] | undefined;

const withVersionHeader: RequestHandler = (_req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    res.json = json;
    const version = res.locals[VERSION];
    if (res.statusCode === 200 && typeof version === "number") {
      res.setHeader("ETag", `"v${version}"`);
    }
    return json(body);
  };
  next();
};

/** Sends a row `GET`'s `200` with the ETag of the row's version. */
export const withRowEtag = mark(function withRowEtag(req, res, next) {
  withVersionHeader(req, res, next);
}, "etag");

const STRONG_VERSION = /^v(\d{1,9})$/;

/**
 * Reads `If-Match` into the versions an update or delete accepts: strong
 * `"v<n>"` tags; a weak or foreign tag matches no version (412 when the row
 * exists), `*` any. The response to a successful update carries the row's
 * new ETag.
 */
export const ifMatchRow = mark(function ifMatchRow(req, res, next) {
  const header = req.header("If-Match");
  if (header !== undefined) {
    const list = parseEntityTagList(header);
    if (list !== "*") {
      const versions = list
        .filter((t) => !t.weak)
        .map((t) => STRONG_VERSION.exec(t.opaque)?.[1])
        .filter((v): v is string => v !== undefined)
        .map(Number);
      res.locals[EXPECTED] = versions.length > 0 ? versions : [0];
    }
  }
  withVersionHeader(req, res, next);
}, "ifMatch");
