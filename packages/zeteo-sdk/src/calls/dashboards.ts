import type { UpdateOptions, WithVersion } from "../etag.js";
import type { Page } from "../types/common.js";
import { listQuery } from "../listQuery.js";
import type { Readable } from "node:stream";
import { ZeteoError } from "../errors.js";
import { lines } from "../ndjson.js";
import type {
  ListSharesOptions,
  SavedQueryShare,
} from "../types/savedQueries.js";
import type {
  SavedPanel,
  SaveAsSavedPanelRequest,
} from "../types/savedPanels.js";
import type {
  AddTabRequest,
  CopyDashboardRequest,
  CreateDashboardRequest,
  Dashboard,
  DashboardShares,
  DashboardSummary,
  DashboardTab,
  ListDashboardsOptions,
  Panel,
  PanelInput,
  PanelLine,
  RunDashboardOptions,
  SharePrincipal,
  TransferOwnerRequest,
  UpdateDashboardRequest,
  UpdatePanelRequest,
  UpdateTabRequest,
} from "../types/dashboards.js";
import {
  readModifyWrite,
  type ChangeFn,
  type ModifyOptions,
} from "../modify.js";
import {
  isObject,
  sendRaw,
  send,
  sendVersioned,
  sendVersionedOrNull,
  type CallContext,
} from "../send.js";

const interrupted = (message: string): ZeteoError =>
  new ZeteoError(`@zeteo-io/sdk: ${message}`, {
    status: null,
    code: "dashboard_run_interrupted",
  });

const isPanelLine = (value: unknown): value is PanelLine =>
  isObject(value) &&
  typeof value.panelId === "string" &&
  typeof value.state === "string";

/**
 * The lines of one dashboard run. The request goes out when iteration starts,
 * and a failure before the stream (`404`, `400`) is thrown from the first
 * `next()`. A stream that ends without its `{ done: true }` line, or holds a
 * line that is neither a panel's nor that one, throws `ZeteoError` with code
 * `dashboard_run_interrupted`. Leaving the loop early (`break`) or aborting
 * the `signal` closes the connection.
 */
async function* runLines(
  ctx: CallContext,
  id: string,
  options: RunDashboardOptions | undefined
): AsyncGenerator<PanelLine> {
  const { tabId, panels, timeRange: timeRange, signal } = options ?? {};
  const body =
    tabId === undefined && panels === undefined && timeRange === undefined
      ? undefined
      : {
          ...(tabId !== undefined && { tabId }),
          ...(panels !== undefined && { panels }),
          ...(timeRange !== undefined && { timeRange: timeRange }),
        };
  const response = await sendRaw(ctx, {
    op: "runDashboard",
    params: { dashboardId: id },
    body,
    once: true,
    stream: true,
    signal,
    headers: { "Accept-Encoding": "gzip" },
  });
  const stream = response.data as Readable;
  try {
    let done = false;
    try {
      for await (const line of lines(stream)) {
        if (done) throw interrupted("the run held a line after its end");
        if (isObject(line) && line.done === true) {
          done = true;
        } else if (isPanelLine(line)) {
          yield line;
        } else {
          throw interrupted("the run held a line that is not a panel's");
        }
      }
    } catch (error) {
      if (error instanceof ZeteoError) throw error;
      throw interrupted(
        signal?.aborted
          ? "the run was aborted by the caller"
          : error instanceof SyntaxError
            ? "a line of the run was not valid JSON"
            : "the run's connection was cut"
      );
    }
    if (!done) throw interrupted("the run ended without its done line");
  } finally {
    stream.destroy();
  }
}

export const dashboardsCalls = (ctx: CallContext) => {
  const get = (id: string): Promise<WithVersion<Dashboard> | null> =>
    sendVersionedOrNull(ctx, {
      op: "getDashboard",
      params: { dashboardId: id },
    });
  const update = (
    id: string,
    body: UpdateDashboardRequest,
    options?: UpdateOptions
  ): Promise<WithVersion<Dashboard>> =>
    sendVersioned(ctx, {
      op: "updateDashboard",
      params: { dashboardId: id },
      body,
      once: true,
      ifMatch: options?.ifMatch,
    });
  return {
    list: (options?: ListDashboardsOptions): Promise<Page<DashboardSummary>> =>
      send(ctx, { op: "listDashboards", query: listQuery(options) }),
    create: (body: CreateDashboardRequest): Promise<Dashboard> =>
      send(ctx, { op: "createDashboard", body, once: true }),
    /**
     * The dashboard with its `version`, to send back as `ifMatch`: to `update`
     * and `delete`, and to `updatePanel` and `removePanel`, which a panel's
     * change is checked against.
     */
    get,
    update,
    /** Reads, changes and writes under `If-Match`, again on a `412`. */
    modify: (
      id: string,
      change: ChangeFn<Dashboard, UpdateDashboardRequest>,
      options?: ModifyOptions
    ): Promise<WithVersion<Dashboard>> =>
      readModifyWrite(
        { get: () => get(id), update: (b, o) => update(id, b, o) },
        change,
        options
      ),
    delete: async (id: string, options?: UpdateOptions): Promise<void> => {
      await send(ctx, {
        op: "deleteDashboard",
        params: { dashboardId: id },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
    copy: (id: string, body: CopyDashboardRequest): Promise<Dashboard> =>
      send(ctx, {
        op: "copyDashboard",
        params: { dashboardId: id },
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
        op: "listDashboardShares",
        params: { dashboardId: id },
        query: listQuery(options),
      }),
    // Never repeated: a second PUT would find the shares already made.
    replaceShares: (
      id: string,
      principals: SharePrincipal[],
      options?: UpdateOptions
    ): Promise<DashboardShares> =>
      send(ctx, {
        op: "replaceDashboardShares",
        params: { dashboardId: id },
        body: { principals },
        once: true,
        ifMatch: options?.ifMatch,
      }),
    transfer: (id: string, body: TransferOwnerRequest): Promise<Dashboard> =>
      send(ctx, {
        op: "transferDashboard",
        params: { dashboardId: id },
        body,
        once: true,
      }),
    /** Adds an empty tab (at most 20 a dashboard). */
    addTab: (id: string, body: AddTabRequest): Promise<DashboardTab> =>
      send(ctx, {
        op: "addDashboardTab",
        params: { dashboardId: id },
        body,
        once: true,
      }),
    /** Renames or moves a tab. `options.ifMatch` is the dashboard's `version`. */
    updateTab: (
      id: string,
      tabId: string,
      body: UpdateTabRequest,
      options?: UpdateOptions
    ): Promise<DashboardTab> =>
      send(ctx, {
        op: "updateDashboardTab",
        params: { dashboardId: id, tabId },
        body,
        once: true,
        ifMatch: options?.ifMatch,
      }),
    /** Removes a tab with its panels; never the last. `options.ifMatch` is the dashboard's `version`. */
    removeTab: async (
      id: string,
      tabId: string,
      options?: UpdateOptions
    ): Promise<void> => {
      await send(ctx, {
        op: "removeDashboardTab",
        params: { dashboardId: id, tabId },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
    addPanel: (id: string, panel: PanelInput): Promise<Panel> =>
      send(ctx, {
        op: "addDashboardPanel",
        params: { dashboardId: id },
        body: panel,
        once: true,
      }),
    /** `options.ifMatch` is the dashboard's `version`. */
    updatePanel: (
      id: string,
      panelId: string,
      body: UpdatePanelRequest,
      options?: UpdateOptions
    ): Promise<Panel> =>
      send(ctx, {
        op: "updateDashboardPanel",
        params: { dashboardId: id, panelId },
        body,
        once: true,
        ifMatch: options?.ifMatch,
      }),
    /** `options.ifMatch` is the dashboard's `version`. */
    removePanel: async (
      id: string,
      panelId: string,
      options?: UpdateOptions
    ): Promise<void> => {
      await send(ctx, {
        op: "removeDashboardPanel",
        params: { dashboardId: id, panelId },
        once: false,
        ifMatch: options?.ifMatch,
      });
    },
    /** Turns a linked panel into an own panel with the saved panel's settings. */
    detachPanel: (id: string, panelId: string): Promise<Panel> =>
      send(ctx, {
        op: "detachDashboardPanel",
        params: { dashboardId: id, panelId },
        once: true,
      }),
    /** Makes a saved panel of the caller's own from an own panel. */
    savePanel: (
      id: string,
      panelId: string,
      body: SaveAsSavedPanelRequest
    ): Promise<SavedPanel> =>
      send(ctx, {
        op: "saveDashboardPanel",
        params: { dashboardId: id, panelId },
        body,
        once: true,
      }),
    /**
     * Runs one tab's panels (`tabId`, else the first) or those named, and
     * yields a `PanelLine` per panel as it is ready (not in the dashboard's order), until its `{ done: true }` line.
     * Never repeated after a failure: a run is long, and zeteo records each one.
     */
    run: (
      id: string,
      options?: RunDashboardOptions
    ): AsyncIterable<PanelLine> => runLines(ctx, id, options),
  };
};
