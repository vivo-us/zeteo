import { header, isObject, send, sendRaw, type CallContext } from "../send.js";
import type { Row, RowKey, VersionedRow } from "../types/rows.js";
import type { UpdateOptions } from "../etag.js";
import { ZeteoError } from "../errors.js";

export interface InsertRowsOptions {
  /** Sent as the `Idempotency-Key`; one is made for the call otherwise. */
  idempotencyKey?: string;
}

// The row's own `version` column is kept; the ETag is what `ifMatch` takes.
const versioned = (response: { data: unknown; headers: unknown }) => ({
  row: (isObject(response.data) ? response.data : {}) as Row,
  version: header(response.headers, "etag") ?? "",
});

const keyParam = (key: RowKey): string => String(key);

export const rowsCalls = (ctx: CallContext) => {
  const get = async (
    sourceId: string,
    tableId: string,
    key: RowKey
  ): Promise<VersionedRow | null> => {
    try {
      return versioned(
        await sendRaw(ctx, {
          op: "getRow",
          params: { sourceId, tableId, key: keyParam(key) },
          dataParams: ["key"],
        })
      );
    } catch (error) {
      if (
        error instanceof ZeteoError &&
        error.status === 404 &&
        error.code === "not_found_or_not_accessible"
      ) {
        return null;
      }
      throw error;
    }
  };
  function insert(
    sourceId: string,
    tableId: string,
    rows: Row[],
    options?: InsertRowsOptions
  ): Promise<Row[]>;
  function insert(
    sourceId: string,
    tableId: string,
    row: Row,
    options?: InsertRowsOptions
  ): Promise<Row>;
  async function insert(
    sourceId: string,
    tableId: string,
    rows: Row | Row[],
    options?: InsertRowsOptions
  ): Promise<Row | Row[]> {
    const many = Array.isArray(rows);
    const out = await send<{ row?: Row; rows?: Row[] }>(ctx, {
      op: "insertRows",
      params: { sourceId, tableId },
      body: many ? { rows } : { row: rows },
      once: true,
      idempotencyKey: options?.idempotencyKey,
    });
    return many ? (out.rows ?? []) : (out.row as Row);
  }
  return {
    /**
     * Inserts one row, or an array of 1 to 1,000 in one transaction (all or
     * none). Answers the rows as stored, defaults, keys and system columns
     * filled. Keyed: a repeat after a dropped connection runs once.
     */
    insert,
    /**
     * The row of `key` with its `version`, the ETag to send back as `ifMatch`;
     * null when there is no such row or the caller cannot reach it. To list or
     * search rows, use `query.run`.
     */
    get,
    /** Changes the named columns of the row. Answers the row as changed, with its new `version`. */
    update: async (
      sourceId: string,
      tableId: string,
      key: RowKey,
      patch: Row,
      options?: UpdateOptions
    ): Promise<VersionedRow> =>
      versioned(
        await sendRaw(ctx, {
          op: "updateRow",
          params: { sourceId, tableId, key: keyParam(key) },
          dataParams: ["key"],
          body: patch,
          once: true,
          ifMatch: options?.ifMatch,
        })
      ),
    /** Deletes the row. The API answers 204. */
    delete: async (
      sourceId: string,
      tableId: string,
      key: RowKey,
      options?: UpdateOptions
    ): Promise<void> => {
      await send(ctx, {
        op: "deleteRow",
        params: { sourceId, tableId, key: keyParam(key) },
        dataParams: ["key"],
        once: true,
        ifMatch: options?.ifMatch,
      });
    },
  };
};
