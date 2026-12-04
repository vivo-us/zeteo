import { exportMethods, type ExportRows, type ExportStream } from "./export.js";
import { send, sendVersioned, sendVersionedOrNull } from "../send.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type { QueryResult } from "../types/query.js";
import type { Page } from "../types/common.js";
import type { CallContext } from "../send.js";
import { listQuery } from "../listQuery.js";
import type {
  CopySavedQueryRequest,
  CreateSavedQueryRequest,
  ListSavedQueriesOptions,
  ReplaceSharesResponse,
  SavedQuery,
  SavedQueryPaging,
  ListSavedQueryUsesOptions,
  ListSharesOptions,
  SavedQueryShare,
  SavedQueryUse,
  SharePrincipal,
  TransferSavedQueryRequest,
  TransferSavedQueryResponse,
  UpdateSavedQueryRequest,
} from "../types/savedQueries.js";
import {
  readModifyWrite,
  type ChangeFn,
  type ModifyOptions,
} from "../modify.js";

interface Subject {
  id: string;
  paging?: SavedQueryPaging;
}

export const savedQueriesCalls = (ctx: CallContext) => {
  const exports = exportMethods(ctx, ({ id, paging }: Subject) => ({
    op: "exportSavedQuery",
    params: { savedQueryId: id },
    body: paging,
  }));
  const get = (id: string): Promise<WithVersion<SavedQuery> | null> =>
    sendVersionedOrNull(ctx, {
      op: "getSavedQuery",
      params: { savedQueryId: id },
    });
  const update = (
    id: string,
    body: UpdateSavedQueryRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<SavedQuery>> =>
    sendVersioned(ctx, {
      op: "updateSavedQuery",
      params: { savedQueryId: id },
      body,
      once: true,
      ifMatch: options?.ifMatch,
    });
  return {
    list: (options?: ListSavedQueriesOptions): Promise<Page<SavedQuery>> =>
      send(ctx, { op: "listSavedQueries", query: listQuery(options) }),
    /** The saved query with its `version`, to send back as `ifMatch`. */
    get,
    create: (body: CreateSavedQueryRequest): Promise<SavedQuery> =>
      send(ctx, { op: "createSavedQuery", body, once: true }),
    update,
    /** Reads, changes and writes under `If-Match`, again on a `412`. */
    modify: (
      id: string,
      change: ChangeFn<SavedQuery, UpdateSavedQueryRequest>,
      options?: ModifyOptions
    ): Promise<WithVersion<SavedQuery>> =>
      readModifyWrite(
        { get: () => get(id), update: (b, o) => update(id, b, o) },
        change,
        options
      ),
    delete: async (id: string, options?: UpdateOptions): Promise<void> => {
      await send(ctx, {
        op: "deleteSavedQuery",
        params: { savedQueryId: id },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
    copy: (id: string, body: CopySavedQueryRequest): Promise<SavedQuery> =>
      send(ctx, {
        op: "copySavedQuery",
        params: { savedQueryId: id },
        body,
        once: true,
      }),
    /**
     * Runs it as stored, or with `paging` in place of its `limit` and
     * `offset`. A saved query the caller may not run is a `ZeteoError` with
     * code `saved_query_not_accessible` (403). Read-only, like `query.run`,
     * so it may be repeated after a 5xx.
     */
    run: (
      id: string,
      paging?: SavedQueryPaging,
      options?: { signal?: AbortSignal }
    ): Promise<QueryResult> =>
      send(ctx, {
        op: "runSavedQuery",
        params: { savedQueryId: id },
        body: paging,
        once: false,
        signal: options?.signal,
      }),
    /** The same streaming reads as `client.export`, of a saved query. */
    export: {
      rows: (
        id: string,
        paging?: SavedQueryPaging,
        options?: { signal?: AbortSignal }
      ): Promise<ExportRows> => exports.rows({ id, paging }, options),
      stream: (
        id: string,
        paging?: SavedQueryPaging,
        options?: { format?: "ndjson" | "csv"; signal?: AbortSignal }
      ): Promise<ExportStream> => exports.stream({ id, paging }, options),
    },
    /**
     * The dashboards and saved panels built on it (`zeteo.dashboards.read`).
     */
    /** A page of the dashboards and saved panels built on the saved query (`paginate` follows it). */
    dashboards: (
      id: string,
      options?: ListSavedQueryUsesOptions
    ): Promise<Page<SavedQueryUse>> =>
      send(ctx, {
        op: "listSavedQueryDashboards",
        params: { savedQueryId: id },
        query: listQuery(options),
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
        op: "listSavedQueryShares",
        params: { savedQueryId: id },
        query: listQuery(options),
      }),
    // Never repeated: a second PUT would find the users already added and lose the warnings.
    replaceShares: (
      id: string,
      principals: SharePrincipal[],
      options?: UpdateOptions
    ): Promise<ReplaceSharesResponse> =>
      send(ctx, {
        op: "replaceSavedQueryShares",
        params: { savedQueryId: id },
        body: { principals },
        once: true,
        ifMatch: options?.ifMatch,
      }),
    transfer: (
      id: string,
      body: TransferSavedQueryRequest
    ): Promise<TransferSavedQueryResponse> =>
      send(ctx, {
        op: "transferSavedQuery",
        params: { savedQueryId: id },
        body,
        once: true,
      }),
  };
};
