import { send, sendVersioned, sendVersionedOrNull } from "../send.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type { Page } from "../types/common.js";
import type { CallContext } from "../send.js";
import { listQuery } from "../listQuery.js";
import type {
  AddTablesRequest,
  CreateUploadSourceRequest,
  ReuploadTableRequest,
  TransferSourceRequest,
  UpdateUploadColumnRequest,
} from "../types/uploads.js";
import type {
  Column,
  CreateManagedTableRequest,
  ManagedColumnChange,
  ManagedColumnDefinition,
  CreateSourceRequest,
  DeclareRelationRequest,
  RenameRelationRequest,
  ListSourcesOptions,
  ListRelationsOptions,
  ListTablesOptions,
  MergedColumnsResponse,
  MergedTableRequest,
  PatchTableRequest,
  RefreshSummary,
  SyncSummary,
  Relation,
  Source,
  Table,
  TableDetail,
  TestSourceResponse,
  UpdateSourceRequest,
} from "../types/sources.js";
import {
  readModifyWrite,
  type ChangeFn,
  type ModifyOptions,
} from "../modify.js";

export const sourcesCalls = (ctx: CallContext) => {
  const get = (sourceId: string): Promise<WithVersion<Source> | null> =>
    sendVersionedOrNull(ctx, { op: "getSource", params: { sourceId } });
  const update = (
    sourceId: string,
    body: UpdateSourceRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<Source>> =>
    sendVersioned(ctx, {
      op: "updateSource",
      params: { sourceId },
      body,
      once: true,
      ifMatch: options?.ifMatch,
    });
  const getTable = (
    sourceId: string,
    tableId: string
  ): Promise<WithVersion<TableDetail> | null> =>
    sendVersionedOrNull(ctx, {
      op: "getTable",
      params: { sourceId, tableId },
    });
  const updateTable = (
    sourceId: string,
    tableId: string,
    body: PatchTableRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<TableDetail>> =>
    sendVersioned(ctx, {
      op: "patchTable",
      params: { sourceId, tableId },
      body,
      once: true,
      ifMatch: options?.ifMatch,
    });
  return {
    list: (options?: ListSourcesOptions): Promise<Page<Source>> =>
      send(ctx, { op: "listSources", query: listQuery(options) }),
    /** The source with its `version`, to send back as `ifMatch`. */
    get,
    /** A database, or (`type: "upload"`) a source from the caller's staging of a file or a spreadsheet. */
    create: (
      body: CreateSourceRequest | CreateUploadSourceRequest
    ): Promise<Source> => send(ctx, { op: "createSource", body, once: true }),
    update,
    /** Reads, changes and writes under `If-Match`, again on a `412`. */
    modify: (
      sourceId: string,
      change: ChangeFn<Source, UpdateSourceRequest>,
      options?: ModifyOptions
    ): Promise<WithVersion<Source>> =>
      readModifyWrite(
        { get: () => get(sourceId), update: (b, o) => update(sourceId, b, o) },
        change,
        options
      ),
    // The API answers 204.
    archive: async (sourceId: string): Promise<void> => {
      await send(ctx, {
        op: "archiveSource",
        params: { sourceId },
        once: true,
      });
    },
    /** An upload source only: deletes its data. The API answers 204. */
    delete: async (
      sourceId: string,
      options?: UpdateOptions
    ): Promise<void> => {
      await send(ctx, {
        op: "deleteSource",
        params: { sourceId },
        once: true,
        ifMatch: options?.ifMatch,
      });
    },
    /** An upload source only: hands it to another user. */
    transfer: (
      sourceId: string,
      body: TransferSourceRequest
    ): Promise<Source> =>
      send(ctx, {
        op: "transferSource",
        params: { sourceId },
        body,
        once: true,
      }),
    /** An upload source only: adds tables from the caller's staging. */
    addTables: (sourceId: string, body: AddTablesRequest): Promise<Source> =>
      send(ctx, {
        op: "addTables",
        params: { sourceId },
        body,
        once: true,
      }),
    /** An upload source only: loads a table again from the caller's staging. */
    reuploadTable: (
      sourceId: string,
      tableId: string,
      body: ReuploadTableRequest,
      options?: UpdateOptions
    ): Promise<Source> =>
      send(ctx, {
        op: "reuploadTable",
        params: { sourceId, tableId },
        body,
        once: true,
        ifMatch: options?.ifMatch,
      }),
    /** An upload source only: removes a table. The API answers 204. */
    removeTable: async (
      sourceId: string,
      tableId: string,
      options?: UpdateOptions
    ): Promise<void> => {
      await send(ctx, {
        op: "deleteTable",
        params: { sourceId, tableId },
        once: true,
        ifMatch: options?.ifMatch,
      });
    },
    /** An upload source only: merges two or more of its tables as one view. */
    createMergedTable: (
      sourceId: string,
      body: MergedTableRequest
    ): Promise<Table> =>
      send(ctx, {
        op: "createMergedTable",
        params: { sourceId },
        body,
        once: true,
      }),
    /** A merged table only: replaces its definition. */
    updateMergedTable: (
      sourceId: string,
      tableId: string,
      body: MergedTableRequest,
      options?: UpdateOptions
    ): Promise<Table> =>
      send(ctx, {
        op: "putMergedTable",
        params: { sourceId, tableId },
        body,
        once: true,
        ifMatch: options?.ifMatch,
      }),
    /** An upload source only: the union of the given tables' columns and a suggested label for each, for merging them. */
    mergedColumns: (
      sourceId: string,
      memberTableIds: string[]
    ): Promise<MergedColumnsResponse> =>
      send(ctx, {
        op: "getMergedColumns",
        params: { sourceId },
        query: { member: memberTableIds },
      }),
    /** An upload source only: retypes, renames or describes a column. */
    updateColumn: (
      sourceId: string,
      tableId: string,
      columnId: string,
      body: UpdateUploadColumnRequest,
      options?: UpdateOptions
    ): Promise<Source> =>
      send(ctx, {
        op: "updateColumn",
        params: { sourceId, tableId, columnId },
        body,
        once: true,
        ifMatch: options?.ifMatch,
      }),
    /** A managed table (an upload source's, written through `rows`): creates it from a definition. */
    createManagedTable: (
      sourceId: string,
      body: CreateManagedTableRequest
    ): Promise<TableDetail> =>
      send(ctx, {
        op: "addTables",
        params: { sourceId },
        body: { kind: "managed", ...body },
        once: true,
      }),
    /** A managed table only: renames it or changes its primary key. */
    changeManagedTable: (
      sourceId: string,
      tableId: string,
      body: Pick<PatchTableRequest, "name" | "primaryKey">,
      options?: UpdateOptions
    ): Promise<WithVersion<TableDetail>> =>
      updateTable(sourceId, tableId, body, options),
    /** A managed table only: adds a column. */
    addColumn: (
      sourceId: string,
      tableId: string,
      body: ManagedColumnDefinition,
      options?: UpdateOptions
    ): Promise<WithVersion<Column>> =>
      sendVersioned(ctx, {
        op: "addManagedColumn",
        params: { sourceId, tableId },
        body,
        once: true,
        ifMatch: options?.ifMatch,
      }),
    /** A managed table only: changes a column in place (type, name, nullability, unique, default, enum, `enumRenames`). */
    changeColumn: (
      sourceId: string,
      tableId: string,
      columnId: string,
      body: ManagedColumnChange,
      options?: UpdateOptions
    ): Promise<WithVersion<Column>> =>
      sendVersioned(ctx, {
        op: "updateColumn",
        params: { sourceId, tableId, columnId },
        body,
        once: true,
        ifMatch: options?.ifMatch,
      }),
    /** A managed table only: drops a column. The API answers 204. */
    dropColumn: async (
      sourceId: string,
      tableId: string,
      columnId: string,
      options?: UpdateOptions
    ): Promise<void> => {
      await send(ctx, {
        op: "deleteManagedColumn",
        params: { sourceId, tableId, columnId },
        once: true,
        ifMatch: options?.ifMatch,
      });
    },
    test: (sourceId: string): Promise<TestSourceResponse> =>
      send(ctx, { op: "testSource", params: { sourceId }, once: true }),
    /** An upload source is synced instead (Sync now) and answers a `SyncSummary`; `409 nothing_to_sync` without Google Sheets tables. */
    refresh: (sourceId: string): Promise<RefreshSummary | SyncSummary> =>
      send(ctx, { op: "refreshSource", params: { sourceId }, once: true }),
    tables: {
      list: (
        sourceId: string,
        options?: ListTablesOptions
      ): Promise<Page<Table>> =>
        send(ctx, {
          op: "listTables",
          params: { sourceId },
          query: listQuery(options),
        }),
      /**
       * The table with its `version`, to send back as `ifMatch`: to `update`,
       * `reuploadTable`, `removeTable`, `updateMergedTable` and `updateColumn`.
       */
      get: getTable,
      update: updateTable,
      /** Reads, changes and writes under `If-Match`, again on a `412`. */
      modify: (
        sourceId: string,
        tableId: string,
        change: ChangeFn<TableDetail, PatchTableRequest>,
        options?: ModifyOptions
      ): Promise<WithVersion<TableDetail>> =>
        readModifyWrite(
          {
            get: () => getTable(sourceId, tableId),
            update: (b, o) => updateTable(sourceId, tableId, b, o),
          },
          change,
          options
        ),
    },
    relations: {
      list: (
        sourceId: string,
        options?: ListRelationsOptions
      ): Promise<Page<Relation>> =>
        send(ctx, {
          op: "listRelations",
          params: { sourceId },
          query: listQuery(options),
        }),
      declare: (
        sourceId: string,
        body: DeclareRelationRequest
      ): Promise<Relation> =>
        send(ctx, {
          op: "declareRelation",
          params: { sourceId },
          body,
          once: true,
        }),
      update: (
        sourceId: string,
        relationId: string,
        body: RenameRelationRequest
      ): Promise<Relation> =>
        send(ctx, {
          op: "updateRelation",
          params: { sourceId, relationId },
          body,
          once: true,
        }),
      delete: async (sourceId: string, relationId: string): Promise<void> => {
        await send(ctx, {
          op: "deleteRelation",
          params: { sourceId, relationId },
          once: false,
        });
      },
    },
  };
};
