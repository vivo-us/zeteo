import { send, type CallContext } from "../send.js";
import type { Page } from "../types/common.js";
import { listQuery } from "../listQuery.js";
import type {
  CreateIdentityKeyRequest,
  IdentityKey,
  IdentityKeyName,
  IdentityValue,
  ListIdentityKeysOptions,
  ListIdentityValuesOptions,
  ListMissingIdentityValuesOptions,
  MissingIdentityValue,
  NewIdentityValue,
  AddIdentityValuesResult,
  UpdateIdentityKeyRequest,
} from "../types/grants.js";

export const identityKeysCalls = (ctx: CallContext) => ({
  /**
   * Paged like every list (`paginate` follows it). A caller with only
   * `zeteo.uploads.write` gets `IdentityKeyName`s: no ids, counts or values.
   */
  list: (
    options?: ListIdentityKeysOptions
  ): Promise<Page<IdentityKey | IdentityKeyName>> =>
    send(ctx, { op: "listIdentityKeys", query: listQuery(options) }),
  /** A name already in use is a 409 `conflict`. */
  create: (body: CreateIdentityKeyRequest): Promise<IdentityKey> =>
    send(ctx, { op: "createIdentityKey", body, once: true }),
  update: (
    keyId: string,
    body: UpdateIdentityKeyRequest
  ): Promise<IdentityKey> =>
    send(ctx, {
      op: "updateIdentityKey",
      params: { keyId },
      body,
      once: true,
    }),
  /** Refused with `identity_key_in_use` (409, `grantIds`) while a grant's rule names the key. */
  delete: async (keyId: string): Promise<void> => {
    await send(ctx, {
      op: "deleteIdentityKey",
      params: { keyId },
      once: false,
    });
  },
  values: {
    list: (
      keyId: string,
      options?: ListIdentityValuesOptions
    ): Promise<Page<IdentityValue>> =>
      send(ctx, {
        op: "listIdentityValues",
        params: { keyId },
        query: listQuery(options),
      }),
    /**
     * Up to 1,000 pairs, all or none; a value another user holds is
     * `identity_value_taken` (409, `value`). `warnings` names new values close
     * to another user's (`near_duplicate`).
     */
    add: (
      keyId: string,
      values: NewIdentityValue[]
    ): Promise<AddIdentityValuesResult> =>
      send(ctx, {
        op: "addIdentityValues",
        params: { keyId },
        body: { values },
        once: true,
      }),
    delete: async (keyId: string, valueId: string): Promise<void> => {
      await send(ctx, {
        op: "deleteIdentityValue",
        params: { keyId, valueId },
        once: false,
      });
    },
  },
  /** A page of the users a rule using the key reaches who hold no value under it. */
  missing: (
    keyId: string,
    options?: ListMissingIdentityValuesOptions
  ): Promise<Page<MissingIdentityValue>> =>
    send(ctx, {
      op: "listMissingIdentityValues",
      params: { keyId },
      query: listQuery(options),
    }),
});
