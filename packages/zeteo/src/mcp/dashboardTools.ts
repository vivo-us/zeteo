import { SavedQueryNotAccessibleError } from "../utils/errors.js";
import { ListDashboardsQuerySchema } from "../dashboards/list.js";
import { MCP_READ } from "../definitions/tereoDeclaration.js";
import { DASHBOARD_CARD_URI, withCardNote } from "./card.js";
import type { DashboardView } from "../views/dashboard.js";
import { chartSchema } from "../dashboards/chart.js";
import { NotFoundError } from "../utils/errors.js";
import { CHART_SUMMARY } from "./reference.js";
import { mcpListAt } from "../utils/cursor.js";
import type { TereoMcp } from "@tereo-io/mcp";
import { requireDataRead } from "./caller.js";
import { db } from "../utils/db/index.js";
import { inToolCall } from "./errors.js";
import { commit } from "./commit.js";
import { z } from "zod";
import {
  PanelSubtitleSchema,
  PanelTitleSchema,
  PlaceFields,
  TimeColumnSchema,
  placeIssues,
} from "../routes/v1/dashboards/dashboard/panels/schemas.js";
import {
  TabNameSchema,
  TabPositionSchema,
} from "../routes/v1/dashboards/dashboard/tabs/schemas.js";
import {
  DashboardDescriptionSchema,
  DashboardNameSchema,
  RefreshSecondsSchema,
  ThemeSchema,
  TimeRangeSchema,
} from "../routes/v1/dashboards/schemas.js";
import {
  prepareAddPanel,
  prepareCreateDashboard,
  prepareDeleteDashboard,
  prepareDetachPanel,
  getDashboard,
  listDashboards,
  prepareRemovePanel,
  prepareUpdateDashboard,
  prepareUpdatePanel,
} from "../dashboards/service.js";
import {
  prepareAddTab,
  prepareRemoveTab,
  prepareUpdateTab,
} from "../dashboards/tabs.js";

/** The most one list returns; `truncated` says when it stopped there. */
const LIST_LIMIT = 100;

const Id = (what: string) => z.string().min(1).max(64).describe(what);

/** A view without the owner's id (a model has no use for it). */
const forModel = <T extends { owner: { id: string; name: string | null } }>(
  view: T
) => {
  const { owner, ...rest } = view;
  return { ...rest, owner: { name: owner.name } };
};

const TabId = (what: string) =>
  Id(what)
    .optional()
    .describe(`${what}; the dashboard's first tab when left out`);

/** A panel as the tools return it: with its tab's name beside its tab's id. */
const withTabName = async <T extends { tabId: string }>(
  dashboardId: string,
  panel: T
): Promise<T & { tabName: string | null }> => {
  const row = await db.dashboards.findWithPanels(dashboardId);
  const tab = row?.tabs.find((t) => t.id === panel.tabId);
  return { ...panel, tabName: tab?.name ?? null };
};

/**
 * The tools for dashboards, their tabs and their panels. Each calls the service the API
 * calls, so the validation, the audit events and what a caller who cannot run
 * a panel is shown are the same.
 */
export const defineDashboardTools = (mcp: TereoMcp, cards: boolean): void => {
  mcp.define({
    name: "list_dashboards",
    title: "List dashboards",
    description:
      'List the dashboards you own ("mine", the default) or others shared with you ("shared"). Returns { dashboards: [{ id, name, description, owner, timeRange, refreshSeconds, theme, url? }], truncated }; truncated is true when only the first 100 are shown. Give the user a dashboard\'s url, when it has one, to open it.',
    permission: MCP_READ,
    readOnly: true,
    input: z.strictObject({ scope: z.enum(["mine", "shared"]).optional() }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        const page = await listDashboards(
          caller,
          ListDashboardsQuerySchema.parse({
            scope: input.scope ?? "mine",
            limit: LIST_LIMIT,
          }),
          mcpListAt("list_dashboards")
        );
        return {
          dashboards: page.data.map(forModel),
          truncated: page.hasMore,
        };
      }),
  });

  mcp.define({
    name: "get_dashboard",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Get a dashboard",
    description: withCardNote(
      cards,
      "dashboard",
      "Read one dashboard by id, with its tabs ({ id, name, position }, in order) and its panels: each with its id, tabId, place on its tab's grid, title, state and, when you can run it, its chart, timeColumn and savedQueryId (or savedPanelId). A panel whose state is not ok carries none of those, and a message that says what to do. A panel of kind section is a section header: a title and optional subtitle across the grid, with nothing to run. Includes url when the dashboard has one."
    ),
    permission: MCP_READ,
    readOnly: true,
    input: z.strictObject({ id: Id("The dashboard's id") }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        return forModel(await getDashboard(caller, input.id));
      }),
  });

  mcp.define({
    name: "create_dashboard",
    title: "Create a dashboard",
    description:
      "Create an empty dashboard of your own, with one tab (Overview); add panels with add_panel and more tabs with add_tab. timeRange is its default range for panels that have a time column (for example last_30_days). refreshSeconds is the auto-refresh interval. Returns the dashboard, with url when it has one: give it to the user.",
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    input: z.strictObject({
      name: DashboardNameSchema.describe("A name, unique among your own"),
      description: DashboardDescriptionSchema.optional(),
      timeRange: TimeRangeSchema.optional(),
      refreshSeconds: RefreshSecondsSchema.optional(),
      theme: ThemeSchema.optional(),
    }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        return forModel(
          await commit(await prepareCreateDashboard(caller, input))
        );
      }),
  });

  mcp.define({
    name: "update_dashboard",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Change a dashboard",
    description: withCardNote(
      cards,
      "dashboard",
      "Change the settings of a dashboard you own: name, description, timeRange, refreshSeconds, theme. Only what you give changes; panels are changed with add_panel, update_panel and remove_panel."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    idempotent: true,
    input: z.strictObject({
      id: Id("The dashboard's id"),
      name: DashboardNameSchema.optional(),
      description: DashboardDescriptionSchema.optional(),
      timeRange: TimeRangeSchema.optional(),
      refreshSeconds: RefreshSecondsSchema.optional(),
      theme: ThemeSchema.optional(),
    }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        const { id, ...patch } = input;
        return forModel(
          await commit(await prepareUpdateDashboard(caller, id, patch))
        );
      }),
  });

  mcp.define({
    name: "delete_dashboard",
    title: "Delete a dashboard",
    description:
      "Delete a dashboard you own, with its panels, for good. Call it only when the user asks.",
    permission: MCP_READ,
    readOnly: false,
    destructive: true,
    idempotent: true,
    input: z.strictObject({ id: Id("The dashboard's id") }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        // Own dashboards only over MCP: the service also lets a holder of
        // zeteo.dashboards.write delete another's, which a model must not.
        const row = await db.dashboards.findById(input.id);
        if (!row || row.ownerId !== caller.userId) {
          throw new NotFoundError("Dashboard not found");
        }
        await commit(await prepareDeleteDashboard(caller, input.id));
        return { deleted: true };
      }),
  });

  mcp.define({
    name: "add_panel",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Add a panel",
    description: withCardNote(
      cards,
      "dashboard",
      `Add a panel to a dashboard you own: a saved query shown as a chart. Requires dashboardId, savedQueryId and chart. ${CHART_SUMMARY} timeColumn, a date or timestamp column path, makes the panel follow the dashboard's time range. Check the chart with preview_panel first. tabId puts it on that tab (else the first). Leave x, y, w and h out to place it in the first free cell of its tab at its chart's default size. Returns the panel; what is wrong with the chart or timeColumn is told as problems. Call query_guide for chart and placement rules.`
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    input: z
      .strictObject({
        dashboardId: Id("The dashboard's id"),
        tabId: TabId("The tab to add it to"),
        savedQueryId: Id("The saved query to show"),
        chart: chartSchema,
        timeColumn: TimeColumnSchema.optional().describe(
          "A date or timestamp column path of the query, filtered by the dashboard's time range"
        ),
        title: PanelTitleSchema.optional(),
        ...PlaceFields,
      })
      .superRefine(placeIssues),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        return commit(
          await prepareAddPanel(caller, input.dashboardId, {
            kind: "own",
            tabId: input.tabId,
            savedQueryId: input.savedQueryId,
            chart: input.chart,
            timeColumn: input.timeColumn,
            title: input.title,
            x: input.x,
            y: input.y,
            w: input.w,
            h: input.h,
          })
        ).then((panel) => withTabName(input.dashboardId, panel));
      }),
  });

  mcp.define({
    name: "update_panel",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Change a panel",
    description: withCardNote(
      cards,
      "dashboard",
      "Change an own panel of a dashboard you own: its chart, timeColumn, title, place or tab. Only what you give changes. tabId moves it to that tab, to the first free cell there unless you give x and y. A linked panel has no chart of its own: change the saved panel, or detach_panel first. A section header takes title, subtitle, tabId, y and h (at most 3) only."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    idempotent: true,
    input: z
      .strictObject({
        dashboardId: Id("The dashboard's id"),
        panelId: Id("The panel's id"),
        tabId: Id("The tab to move it to").optional(),
        chart: chartSchema.optional(),
        timeColumn: TimeColumnSchema.optional(),
        title: PanelTitleSchema.optional(),
        subtitle: PanelSubtitleSchema.nullable()
          .optional()
          .describe("A section header's subtitle; null removes it"),
        ...PlaceFields,
      })
      .superRefine(placeIssues),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        const { dashboardId, panelId, ...patch } = input;
        // A panel whose saved query the caller can no longer run is not
        // theirs to change: the generic notice, as for every other use of it.
        const view: DashboardView = await getDashboard(caller, dashboardId);
        const panel = view.panels.find((p) => p.id === panelId);
        if (panel?.state === "not_accessible") {
          throw new SavedQueryNotAccessibleError();
        }
        return withTabName(
          dashboardId,
          await commit(
            await prepareUpdatePanel(caller, dashboardId, panelId, patch)
          )
        );
      }),
  });

  mcp.define({
    name: "add_section",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Add a section header",
    description: withCardNote(
      cards,
      "dashboard",
      "Add a section header to a dashboard you own: a title and an optional subtitle across the whole grid, above a group of panels. It runs nothing. tabId puts it on that tab (else the first). Give y to put it at that row (move the panels below it with update_panel), or leave it out to add it under everything. h is its height in rows, 1 to 3 (1 when left out). Returns the panel, of kind section."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    input: z.strictObject({
      dashboardId: Id("The dashboard's id"),
      tabId: TabId("The tab to add it to"),
      title: PanelTitleSchema,
      subtitle: PanelSubtitleSchema.optional(),
      y: PlaceFields.y,
      h: PlaceFields.h,
    }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        return commit(
          await prepareAddPanel(caller, input.dashboardId, {
            kind: "section",
            tabId: input.tabId,
            title: input.title,
            subtitle: input.subtitle,
            ...(input.y !== undefined && { x: 0, y: input.y }),
            h: input.h,
          })
        ).then((panel) => withTabName(input.dashboardId, panel));
      }),
  });

  mcp.define({
    name: "remove_panel",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Remove a panel",
    description: withCardNote(
      cards,
      "dashboard",
      "Remove a panel from a dashboard you own."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: true,
    idempotent: true,
    input: z.strictObject({
      dashboardId: Id("The dashboard's id"),
      panelId: Id("The panel's id"),
    }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        await commit(
          await prepareRemovePanel(caller, input.dashboardId, input.panelId)
        );
        return { removed: true };
      }),
  });

  mcp.define({
    name: "link_saved_panel",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Add a saved panel to a dashboard",
    description: withCardNote(
      cards,
      "dashboard",
      "Add a saved panel you own or that is shared with you to a dashboard you own, as a linked panel: a later change of the saved panel shows on the dashboard. tabId puts it on that tab (else the first). Leave x, y, w and h out to place it in the first free cell of its tab."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    input: z
      .strictObject({
        dashboardId: Id("The dashboard's id"),
        tabId: TabId("The tab to add it to"),
        savedPanelId: Id("The saved panel's id"),
        title: PanelTitleSchema.optional(),
        ...PlaceFields,
      })
      .superRefine(placeIssues),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        return commit(
          await prepareAddPanel(caller, input.dashboardId, {
            kind: "linked",
            tabId: input.tabId,
            savedPanelId: input.savedPanelId,
            title: input.title,
            x: input.x,
            y: input.y,
            w: input.w,
            h: input.h,
          })
        ).then((panel) => withTabName(input.dashboardId, panel));
      }),
  });

  mcp.define({
    name: "detach_panel",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Detach a linked panel",
    description: withCardNote(
      cards,
      "dashboard",
      "Turn a linked panel of a dashboard you own into an own panel with a copy of the saved panel's saved query, chart and time column, keeping its place and title."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    input: z.strictObject({
      dashboardId: Id("The dashboard's id"),
      panelId: Id("The panel's id"),
    }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        return withTabName(
          input.dashboardId,
          await commit(
            await prepareDetachPanel(caller, input.dashboardId, input.panelId)
          )
        );
      }),
  });
  mcp.define({
    name: "add_tab",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Add a tab",
    description: withCardNote(
      cards,
      "dashboard",
      "Add an empty tab to a dashboard you own: a page with its own grid of panels. name is unique on the dashboard whatever the case. position is its place among the tabs, from 0 (at the end when left out). A dashboard has at most 20 tabs. Returns the tab { id, name, position }; put panels on it with add_panel's tabId."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    input: z.strictObject({
      dashboardId: Id("The dashboard's id"),
      name: TabNameSchema.describe("The tab's name, 1-60 characters"),
      position: TabPositionSchema.optional(),
    }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        const { dashboardId, ...tab } = input;
        return commit(await prepareAddTab(caller, dashboardId, tab));
      }),
  });

  mcp.define({
    name: "update_tab",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Rename or move a tab",
    description: withCardNote(
      cards,
      "dashboard",
      "Rename a tab of a dashboard you own, or move it to another place among the tabs (position, from 0). Only what you give changes. Returns the tab { id, name, position }."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: false,
    idempotent: true,
    input: z.strictObject({
      dashboardId: Id("The dashboard's id"),
      tabId: Id("The tab's id"),
      name: TabNameSchema.optional(),
      position: TabPositionSchema.optional(),
    }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        const { dashboardId, tabId, ...patch } = input;
        return commit(
          await prepareUpdateTab(caller, dashboardId, tabId, patch)
        );
      }),
  });

  mcp.define({
    name: "remove_tab",
    ...(cards && { ui: { resourceUri: DASHBOARD_CARD_URI } }),
    title: "Remove a tab",
    description: withCardNote(
      cards,
      "dashboard",
      "Remove a tab of a dashboard you own, with every panel on it, for good. A dashboard keeps at least one tab. Call it only when the user asks; move panels they want to keep first with update_panel's tabId."
    ),
    permission: MCP_READ,
    readOnly: false,
    destructive: true,
    idempotent: true,
    input: z.strictObject({
      dashboardId: Id("The dashboard's id"),
      tabId: Id("The tab's id"),
    }),
    handler: (input, ctx) =>
      inToolCall(ctx, async () => {
        const caller = requireDataRead(ctx.auth);
        await commit(
          await prepareRemoveTab(caller, input.dashboardId, input.tabId)
        );
        return { removed: true };
      }),
  });
};
