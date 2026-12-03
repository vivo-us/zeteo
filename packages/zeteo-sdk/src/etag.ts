import { ZeteoError } from "./errors.js";

/**
 * A resource with the `ETag` zeteo returned with it, as `version`: the value
 * an update takes as `ifMatch`. Every `get` of a resource that has a version
 * returns this, and so does an update, with the version it wrote.
 */
export type WithVersion<T> = T & { version: string };

/**
 * What an update takes. `ifMatch` is the `version` of the resource being
 * changed; when someone else has changed it since, the update is
 * `412 precondition_failed` and writes nothing. Optional: zeteo applies an
 * update without it to whatever is there. Prefer `modify`, which reads,
 * changes and writes under `If-Match` and tries again on a `412`.
 */
export interface UpdateOptions {
  ifMatch?: string;
}

/** Whether `error` is the `412 precondition_failed` of a stale `If-Match`. */
export const isStale = (error: unknown): boolean =>
  error instanceof ZeteoError &&
  error.status === 412 &&
  error.code === "precondition_failed";
