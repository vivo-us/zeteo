import { send, sendVersioned, sendVersionedOrNull } from "../send.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type { QueryResult } from "../types/query.js";
import type { CallContext } from "../send.js";
import type {
  ListMetricsResponse,
  Metric,
  MetricInput,
  PreviewMetricRequest,
  UpdateMetricRequest,
} from "../types/measures.js";
import {
  readModifyWrite,
  type ChangeFn,
  type ModifyOptions,
} from "../modify.js";

export const metricsCalls = (ctx: CallContext) => {
  const get = (
    sourceId: string,
    metricId: string
  ): Promise<WithVersion<Metric> | null> =>
    sendVersionedOrNull(ctx, {
      op: "getMetric",
      params: { sourceId, metricId },
    });
  const update = (
    sourceId: string,
    metricId: string,
    body: UpdateMetricRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<Metric>> =>
    sendVersioned(ctx, {
      op: "updateMetric",
      params: { sourceId, metricId },
      body,
      once: true,
      ifMatch: options?.ifMatch,
    });
  return {
    /** The source's metrics as the caller may see them, some of them redacted. */
    list: (sourceId: string): Promise<ListMetricsResponse> =>
      send(ctx, { op: "listMetrics", params: { sourceId } }),
    /**
     * Refused as a `ZeteoError` when the formula does not plan (400 with the
     * query error code and `path`), or with `measure_name_taken` (409).
     */
    create: (sourceId: string, body: MetricInput): Promise<Metric> =>
      send(ctx, {
        op: "createMetric",
        params: { sourceId },
        body,
        once: true,
      }),
    /** The metric with its `version`, to send back as `ifMatch`. */
    get,
    update,
    /** Reads, changes and writes under `If-Match`, again on a `412`. */
    modify: (
      sourceId: string,
      metricId: string,
      change: ChangeFn<Metric, UpdateMetricRequest>,
      options?: ModifyOptions
    ): Promise<WithVersion<Metric>> =>
      readModifyWrite(
        {
          get: () => get(sourceId, metricId),
          update: (b, o) => update(sourceId, metricId, b, o),
        },
        change,
        options
      ),
    delete: async (
      sourceId: string,
      metricId: string,
      options?: UpdateOptions
    ): Promise<void> => {
      await send(ctx, {
        op: "deleteMetric",
        params: { sourceId, metricId },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
    /**
     * Runs a draft metric, not saved, as a metric query. Read-only, so it may
     * be repeated after a 5xx; a run is recorded each time.
     */
    preview: (
      sourceId: string,
      body: PreviewMetricRequest,
      options?: { signal?: AbortSignal }
    ): Promise<QueryResult> =>
      send(ctx, {
        op: "previewMetric",
        params: { sourceId },
        body,
        once: false,
        signal: options?.signal,
      }),
  };
};
