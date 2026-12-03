import { isStale, type UpdateOptions, type WithVersion } from "./etag.js";
import { ZeteoError } from "./errors.js";

/**
 * What a change function returns: the changes to send, or `undefined`/`null`
 * when the resource is already as wanted, which skips the write.
 */
export type Changes<C> = C | null | undefined | void;

/**
 * Given the resource as it is now, the changes to make to it. It may run more
 * than once (once per attempt, each time on a freshly read version), so it
 * must be pure: no side effects, only the returned changes.
 */
export type ChangeFn<T, C> = (
  current: WithVersion<T>
) => Changes<C> | Promise<Changes<C>>;

export interface ModifyOptions {
  /** Attempts before the last `412` is thrown, at least 1. Default 4. */
  attempts?: number;
}

/** A resource read with its version and updated under `If-Match`. */
export interface ModifiableResource<T, C> {
  /** The resource, or null when it does not exist. */
  get: () => Promise<WithVersion<T> | null>;
  update: (changes: C, options: UpdateOptions) => Promise<WithVersion<T>>;
}

const DEFAULT_ATTEMPTS = 4;
const BACKOFF_BASE_MS = 25;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Read, change, write: reads the resource, asks `change` for the changes to
 * make to that version, and sends them with its version as `If-Match`. When
 * someone else wrote in between (`412 precondition_failed`), reads again and
 * asks `change` again, after a short jittered pause, up to `attempts` times;
 * then throws the last `412`. Any other error is thrown at once, a resource
 * that does not exist as a `ZeteoError` with status 404 and code `not_found`.
 *
 * `change` returning `undefined` or `null` skips the write and returns the
 * resource as read. Otherwise returns the updated resource with its new
 * version.
 */
export const readModifyWrite = async <T, C>(
  resource: ModifiableResource<T, C>,
  change: ChangeFn<T, C>,
  { attempts = DEFAULT_ATTEMPTS }: ModifyOptions = {}
): Promise<WithVersion<T>> => {
  const tries = Math.max(1, Math.floor(attempts));
  for (let attempt = 1; ; attempt++) {
    const current = await resource.get();
    if (current === null) {
      throw new ZeteoError("The resource does not exist", {
        status: 404,
        code: "not_found",
      });
    }
    const changes = await change(current);
    if (changes == null) return current;
    try {
      return await resource.update(changes, { ifMatch: current.version });
    } catch (error) {
      if (!isStale(error) || attempt >= tries) throw error;
    }
    // Full jitter, so writers that collided do not collide again in step.
    await sleep(Math.random() * BACKOFF_BASE_MS * 2 ** (attempt - 1));
  }
};
