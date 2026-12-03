import { send, sendVersioned, sendVersionedOrNull } from "../send.js";
import type { SharePrincipal } from "../types/savedQueries.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type { CallContext } from "../send.js";
import type {
  ListMeasuresResponse,
  Measure,
  MeasureEditors,
  MeasureInput,
  PreviewMeasureRequest,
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
    /** The source's measures as the caller may see them, some of them redacted. */
    list: (sourceId: string): Promise<ListMeasuresResponse> =>
      send(ctx, { op: "listMeasures", params: { sourceId } }),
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
    /** The users and groups that may change the source's measures. */
    editors: (sourceId: string): Promise<WithVersion<MeasureEditors>> =>
      sendVersioned(ctx, { op: "listMeasureEditors", params: { sourceId } }),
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
