import { send, sendVersioned, sendVersionedOrNull } from "../send.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type { Page } from "../types/common.js";
import type { CallContext } from "../send.js";
import { listQuery } from "../listQuery.js";
import type {
  CreatePrincipalLimitRequest,
  ListPrincipalLimitsOptions,
  PrincipalLimit,
  UpdatePrincipalLimitRequest,
} from "../types/principalLimits.js";
import {
  readModifyWrite,
  type ChangeFn,
  type ModifyOptions,
} from "../modify.js";

export const principalLimitsCalls = (ctx: CallContext) => {
  const get = (id: string): Promise<WithVersion<PrincipalLimit> | null> =>
    sendVersionedOrNull(ctx, {
      op: "getPrincipalLimit",
      params: { principalLimitId: id },
    });
  const update = (
    id: string,
    body: UpdatePrincipalLimitRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<PrincipalLimit>> =>
    sendVersioned(ctx, {
      op: "updatePrincipalLimit",
      params: { principalLimitId: id },
      body,
      once: true,
      ifMatch: options?.ifMatch,
    });
  return {
    list: (
      options?: ListPrincipalLimitsOptions
    ): Promise<Page<PrincipalLimit>> =>
      send(ctx, { op: "listPrincipalLimits", query: listQuery(options) }),
    /** The limits with their `version`, to send back as `ifMatch`. */
    get,
    create: (body: CreatePrincipalLimitRequest): Promise<PrincipalLimit> =>
      send(ctx, { op: "createPrincipalLimit", body, once: true }),
    update,
    /** Reads, changes and writes under `If-Match`, again on a `412`. */
    modify: (
      id: string,
      change: ChangeFn<PrincipalLimit, UpdatePrincipalLimitRequest>,
      options?: ModifyOptions
    ): Promise<WithVersion<PrincipalLimit>> =>
      readModifyWrite(
        { get: () => get(id), update: (b, o) => update(id, b, o) },
        change,
        options
      ),
    delete: async (id: string, options?: UpdateOptions): Promise<void> => {
      await send(ctx, {
        op: "deletePrincipalLimit",
        params: { principalLimitId: id },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
  };
};
