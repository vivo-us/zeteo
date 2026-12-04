import { send, sendVersioned, sendVersionedOrNull } from "../send.js";
import type { SharePrincipal } from "../types/savedQueries.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type { Page } from "../types/common.js";
import type { CallContext } from "../send.js";
import { listQuery } from "../listQuery.js";
import type {
  ListMeasureEditorsOptions,
  ListMeasuresOptions,
  Measure,
  MeasureAccess,
  MeasureEditor,
  MeasureEditors,
  MeasureInput,
  PreviewMeasureRequest,
  RedactedMeasure,
  PreviewMeasureResponse,
  UpdateMeasureRequest,
} from "../types/measures.js";
import {
  readModifyWrite,
  type ChangeFn,
  type ModifyOptions,
} from "../modify.js";

export const measuresCalls = (ctx: CallContext) => {
  const get = (
    sourceId: string,
    measureId: string
  ): Promise<WithVersion<Measure> | null> =>
    sendVersionedOrNull(ctx, {
      op: "getMeasure",
      params: { sourceId, measureId },
    });
  const update = (
    sourceId: string,
    measureId: string,
    body: UpdateMeasureRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<Measure>> =>
    sendVersioned(ctx, {
      op: "updateMeasure",
      params: { sourceId, measureId },
      body,
      once: true,
      ifMatch: options?.ifMatch,
    });
  return {
    /** A page of the source's measures as the caller may see them, some of them redacted (`paginate` follows it). */
    list: (
      sourceId: string,
      options?: ListMeasuresOptions
    ): Promise<Page<Measure | RedactedMeasure>> =>
      send(ctx, {
        op: "listMeasures",
        params: { sourceId },
        query: listQuery(options),
      }),
    /** Whether the caller may change the source's measures and metrics, and its editor list. */
    access: (sourceId: string): Promise<MeasureAccess> =>
      send(ctx, { op: "getMeasureAccess", params: { sourceId } }),
    /**
     * Refused as a `ZeteoError` when the measure does not plan (400 with the
     * query error code and `path`), or with `measure_name_taken` (409).
     */
    create: (sourceId: string, body: MeasureInput): Promise<Measure> =>
      send(ctx, {
        op: "createMeasure",
        params: { sourceId },
        body,
        once: true,
      }),
    /** The measure with its `version`, to send back as `ifMatch`. */
    get,
    /** A change that would break measures using this one is `measure_in_use` (409), naming them in `dependents`. */
    update,
    /** Reads, changes and writes under `If-Match`, again on a `412`. */
    modify: (
      sourceId: string,
      measureId: string,
      change: ChangeFn<Measure, UpdateMeasureRequest>,
      options?: ModifyOptions
    ): Promise<WithVersion<Measure>> =>
      readModifyWrite(
        {
          get: () => get(sourceId, measureId),
          update: (b, o) => update(sourceId, measureId, b, o),
        },
        change,
        options
      ),
    /** Refused with `measure_in_use` (409) while other measures use it. */
    delete: async (
      sourceId: string,
      measureId: string,
      options?: UpdateOptions
    ): Promise<void> => {
      await send(ctx, {
        op: "deleteMeasure",
        params: { sourceId, measureId },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
    /**
     * Runs a draft measure, not saved. Read-only, so it may be repeated after a
     * 5xx; a run is recorded each time.
     */
    preview: (
      sourceId: string,
      body: PreviewMeasureRequest,
      options?: { signal?: AbortSignal }
    ): Promise<PreviewMeasureResponse> =>
      send(ctx, {
        op: "previewMeasure",
        params: { sourceId },
        body,
        once: false,
        signal: options?.signal,
      }),
    /**
     * A page of the users and groups that may change the source's measures.
     * Its `version` is the whole list's, whichever page, to send back as
     * `ifMatch` to `replaceEditors`.
     */
    editors: (
      sourceId: string,
      options?: ListMeasureEditorsOptions
    ): Promise<WithVersion<Page<MeasureEditor>>> =>
      sendVersioned(ctx, {
        op: "listMeasureEditors",
        params: { sourceId },
        query: listQuery(options),
      }),
    /** Replaces the whole editor list; repeating it after a 5xx is harmless. */
    replaceEditors: (
      sourceId: string,
      principals: SharePrincipal[],
      options?: UpdateOptions
    ): Promise<WithVersion<MeasureEditors>> =>
      sendVersioned(ctx, {
        op: "replaceMeasureEditors",
        params: { sourceId },
        body: { principals },
        once: false,
        ifMatch: options?.ifMatch,
      }),
  };
};
