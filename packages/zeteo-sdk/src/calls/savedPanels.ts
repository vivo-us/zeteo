import { send, sendVersioned, sendVersionedOrNull } from "../send.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type { QueryResult } from "../types/query.js";
import type { Page } from "../types/common.js";
import type { CallContext } from "../send.js";
import { listQuery } from "../listQuery.js";
import type {
  ListSharesOptions,
  SavedQueryShare,
} from "../types/savedQueries.js";
import type {
  CopySavedPanelRequest,
  CreateSavedPanelRequest,
  ListSavedPanelsOptions,
  PreviewSavedPanelRequest,
  SavedPanel,
  UpdateSavedPanelRequest,
} from "../types/savedPanels.js";
import type {
  DashboardShares,
  SharePrincipal,
  TransferOwnerRequest,
} from "../types/dashboards.js";
import {
  readModifyWrite,
  type ChangeFn,
  type ModifyOptions,
} from "../modify.js";

export const savedPanelsCalls = (ctx: CallContext) => {
  const get = (id: string): Promise<WithVersion<SavedPanel> | null> =>
    sendVersionedOrNull(ctx, {
      op: "getSavedPanel",
      params: { savedPanelId: id },
    });
  const update = (
    id: string,
    body: UpdateSavedPanelRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<SavedPanel>> =>
    sendVersioned(ctx, {
      op: "updateSavedPanel",
      params: { savedPanelId: id },
      body,
      once: true,
      ifMatch: options?.ifMatch,
    });
  return {
    list: (options?: ListSavedPanelsOptions): Promise<Page<SavedPanel>> =>
      send(ctx, { op: "listSavedPanels", query: listQuery(options) }),
    create: (body: CreateSavedPanelRequest): Promise<SavedPanel> =>
      send(ctx, { op: "createSavedPanel", body, once: true }),
    /** The saved panel with its `version`, to send back as `ifMatch`. */
    get,
    update,
    /** Reads, changes and writes under `If-Match`, again on a `412`. */
    modify: (
      id: string,
      change: ChangeFn<SavedPanel, UpdateSavedPanelRequest>,
      options?: ModifyOptions
    ): Promise<WithVersion<SavedPanel>> =>
      readModifyWrite(
        { get: () => get(id), update: (b, o) => update(id, b, o) },
        change,
        options
      ),
    delete: async (id: string, options?: UpdateOptions): Promise<void> => {
      await send(ctx, {
        op: "deleteSavedPanel",
        params: { savedPanelId: id },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
    copy: (id: string, body: CopySavedPanelRequest): Promise<SavedPanel> =>
      send(ctx, {
        op: "copySavedPanel",
        params: { savedPanelId: id },
        body,
        once: true,
      }),
    /**
     * A page of the shares (`paginate` follows it). Its `version` is the whole
     * list's, whichever page, to send back as `ifMatch` to `replaceShares`.
     */
    listShares: (
      id: string,
      options?: ListSharesOptions
    ): Promise<WithVersion<Page<SavedQueryShare>>> =>
      sendVersioned(ctx, {
        op: "listSavedPanelShares",
        params: { savedPanelId: id },
        query: listQuery(options),
      }),
    // Never repeated: a second PUT would find the shares already made.
    replaceShares: (
      id: string,
      principals: SharePrincipal[],
      options?: UpdateOptions
    ): Promise<DashboardShares> =>
      send(ctx, {
        op: "replaceSavedPanelShares",
        params: { savedPanelId: id },
        body: { principals },
        once: true,
        ifMatch: options?.ifMatch,
      }),
    transfer: (id: string, body: TransferOwnerRequest): Promise<SavedPanel> =>
      send(ctx, {
        op: "transferSavedPanel",
        params: { savedPanelId: id },
        body,
        once: true,
      }),
    /**
     * Runs the saved panel's saved query as the caller, with `timeRange`
     * applied to its time column, at most 5000 rows. A panel the caller may not
     * run is a `ZeteoError` with code `saved_query_not_accessible` (403).
     * Read-only, so it may be repeated after a 5xx.
     */
    preview: (
      id: string,
      body?: PreviewSavedPanelRequest,
      options?: { signal?: AbortSignal }
    ): Promise<QueryResult> =>
      send(ctx, {
        op: "previewSavedPanel",
        params: { savedPanelId: id },
        body,
        once: false,
        signal: options?.signal,
      }),
  };
};
