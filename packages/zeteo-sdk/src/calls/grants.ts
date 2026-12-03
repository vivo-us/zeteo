import { send, sendVersioned, sendVersionedOrNull } from "../send.js";
import { readModifyWrite, type ModifyOptions } from "../modify.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type { Page } from "../types/common.js";
import type { CallContext } from "../send.js";
import { listQuery } from "../listQuery.js";
import type {
  CreateGrantRequest,
  EffectiveAccess,
  EffectiveAccessOptions,
  Grant,
  ListGrantsOptions,
  ReplaceGrantRequest,
} from "../types/grants.js";

export const grantsCalls = (ctx: CallContext) => {
  const get = (grantId: string): Promise<WithVersion<Grant> | null> =>
    sendVersionedOrNull(ctx, { op: "getGrant", params: { grantId } });
  // A PUT that replaces whole, so repeating it after a 5xx is harmless.
  const replace = (
    grantId: string,
    body: ReplaceGrantRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<Grant>> =>
    sendVersioned(ctx, {
      op: "replaceGrant",
      params: { grantId },
      body,
      once: false,
      ifMatch: options?.ifMatch,
    });
  return {
    list: (options?: ListGrantsOptions): Promise<Page<Grant>> =>
      send(ctx, { op: "listGrants", query: listQuery(options) }),
    /** The grant with its `version`, to send back as `ifMatch`. */
    get,
    create: (body: CreateGrantRequest): Promise<Grant> =>
      send(ctx, { op: "createGrant", body, once: true }),
    /**
     * One user's combined access to one table, for an admin: columns, rows,
     * the rule in words, the grants it comes from and warnings.
     */
    effective: (options: EffectiveAccessOptions): Promise<EffectiveAccess> =>
      send(ctx, { op: "getEffectiveAccess", query: { ...options } }),
    /** `rowAccess` is required: a body of columns only is refused (400). */
    replace,
    /** Reads the grant, asks `change` for the whole grant to write, and writes it under `If-Match`, again on a `412`. */
    modify: (
      grantId: string,
      change: (
        current: WithVersion<Grant>
      ) => ReplaceGrantRequest | null | undefined,
      options?: ModifyOptions
    ): Promise<WithVersion<Grant>> =>
      readModifyWrite(
        { get: () => get(grantId), update: (b, o) => replace(grantId, b, o) },
        change,
        options
      ),
    delete: async (grantId: string, options?: UpdateOptions): Promise<void> => {
      await send(ctx, {
        op: "deleteGrant",
        params: { grantId },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
  };
};
