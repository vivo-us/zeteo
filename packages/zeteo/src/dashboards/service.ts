import { DEFAULT_SIZES, type ChartSettings, type ChartType } from "./chart.js";
import { TIME_RANGE_KEYS, type TimeRangeKey } from "./timeRange.js";
import { loadAccess, type CallerAccess } from "../grants/access.js";
import { dashboardsList, type DashboardsQuery } from "./list.js";
import { findForViewer } from "../saved-queries/service.js";
import { decideNewPanel, decidePanels } from "./decide.js";
import { hasPermission } from "../utils/permissions.js";
import { db, type Prisma } from "../utils/db/index.js";
import type { Prepared } from "../sharing/prepared.js";
import { groupIdsOf } from "../grants/principals.js";
import type { Caller } from "../middleware/auth.js";
import type { ListAt } from "../utils/cursor.js";
import { audit } from "../utils/transaction.js";
import { panelView } from "../views/panel.js";
import { reaches } from "./reach.js";
import env from "../env.js";
import type {
  Dashboard,
  DashboardPanel,
  DashboardTab,
  DashboardTheme,
  SavedPanel,
  SavedQuery,
} from "../../prisma/generated/client/index.js";
import {
  AUDIT_EVENTS,
  DASHBOARDS_READ,
  DASHBOARDS_WRITE,
} from "../definitions/tereoDeclaration.js";
import type {
  DashboardWithPanels,
  PanelInput as DbPanelInput,
} from "../utils/db/dashboards.js";
import {
  isForeignKeyConstraintError,
  mapUniqueViolation,
} from "../utils/prismaErrors.js";
import {
  dashboardSummary,
  dashboardView,
  uiBaseUrl,
} from "../views/dashboard.js";
import {
  alreadyOwnerError,
  assertGroupsChecked,
  checkNewGroups,
  checkTransferTarget,
  idsOfType,
  includesOwner,
  ownerNames,
  ownerShareError,
  shareViews,
  transferNameTaken,
  type ShareView,
  type SharePrincipal,
} from "../sharing/shares.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  InvalidPanelError,
  NotFoundError,
  SavedQueryNotAccessibleError,
} from "../utils/errors.js";
import {
  DEFAULT_TAB_NAME,
  GRID_COLUMNS,
  MAX_PANELS,
  MAX_SECTION_HEIGHT,
  placePanel,
  type Cell,
} from "./layout.js";

const NOUN = "dashboard";

export const notFound = () => new NotFoundError("Dashboard not found");

const nameTaken = () =>
  "You already have a dashboard with this name; names are unique whatever their case";

/** The audit metadata every entry carries: the names and ids, never a chart. */
const auditMetadata = (row: Dashboard) => ({
  name: row.name,
  ownerId: row.ownerId,
});

/** The stored time range as a key; null for none (or one this version does not know). */
const timeRangeOf = (stored: string | null): TimeRangeKey | null =>
  TIME_RANGE_KEYS.find((k) => k === stored) ?? null;

type ManagePermission = typeof DASHBOARDS_READ | typeof DASHBOARDS_WRITE;

/**
 * Whether the caller may manage the dashboard's shares or owner with
 * `permission`: they own it, or hold it. With `zeteo.dashboards.read`, it is
 * whether they may see the share list.
 */
const mayManage = (
  caller: Caller,
  row: Dashboard,
  permission: ManagePermission
): boolean =>
  row.ownerId === caller.userId ||
  hasPermission(caller.permissions, permission);

// --- Reading -------------------------------------------------------------

/**
 * The dashboard with its panels, when the caller may see that it exists at
 * all: they own it, it is shared with them or one of their groups, or they
 * hold `zeteo.dashboards.read`. Anything else is the one 404.
 */
export const findDashboardForViewer = async (
  caller: Caller,
  id: string,
  groupIds?: readonly string[]
): Promise<DashboardWithPanels> => {
  const row = await db.dashboards.findWithPanels(id);
  if (!row) throw notFound();
  if (
    row.ownerId === caller.userId ||
    hasPermission(caller.permissions, DASHBOARDS_READ)
  ) {
    return row;
  }
  const groups = groupIds ?? (await groupIdsOf(caller));
  if (await db.dashboards.isSharedWith(id, caller.userId, groups)) return row;
  throw notFound();
};

/** The caller's own dashboard, else the 404 (a recipient or an admin has none to change). */
export const findOwned = async (
  caller: Caller,
  id: string
): Promise<Dashboard> => {
  const row = await db.dashboards.findById(id);
  if (!row || row.ownerId !== caller.userId) throw notFound();
  return row;
};

/** What the viewer's views of `rows` carry besides the dashboard: the owner's name, the share count they may see, when it was shared with them. */
const around = async (caller: Caller, rows: Dashboard[]) => {
  const groupIds = await groupIdsOf(caller);
  const [names, counts, shared] = await Promise.all([
    ownerNames([...new Set(rows.map((r) => r.ownerId))]),
    db.dashboards.countShares(
      rows.filter((r) => mayManage(caller, r, DASHBOARDS_READ)).map((r) => r.id)
    ),
    db.dashboards.sharedAtFor(
      rows.map((r) => r.id),
      caller.userId,
      groupIds
    ),
  ]);
  const options = (row: Dashboard) => ({
    ownerName: names.get(row.ownerId) ?? null,
    sharedAt: shared.get(row.id) ?? null,
    uiBaseUrl: uiBaseUrl(env),
    ...(mayManage(caller, row, DASHBOARDS_READ) && {
      shareCount: counts.get(row.id) ?? 0,
    }),
  });
  return options;
};

/** The dashboard as the caller sees it, each panel decided for them. */
const present = async (caller: Caller, row: DashboardWithPanels) => {
  const options = await around(caller, [row]);
  const decisions = await decidePanels(caller, row, timeRangeOf(row.timeRange));
  return dashboardView(row, decisions, options(row));
};

export const presentById = async (caller: Caller, id: string) => {
  const row = await db.dashboards.findWithPanels(id);
  if (!row) throw notFound();
  return present(caller, row);
};

type DashboardOut = Awaited<ReturnType<typeof presentById>>;

/** A page of dashboards for `scope`, as `at` (the request, or an MCP tool's own name) lists them. */
export const listDashboards = async (
  caller: Caller,
  query: DashboardsQuery,
  at: ListAt
) => {
  if (
    query.scope === "all" &&
    !hasPermission(caller.permissions, DASHBOARDS_READ)
  ) {
    throw new ForbiddenError(`Requires the ${DASHBOARDS_READ} permission`);
  }
  const window = dashboardsList.window(at, query);
  const { rows, total } =
    query.scope === "all"
      ? await db.dashboards.listAll(window, query.includeTotal)
      : await db.dashboards.listVisibleTo(
          {
            userId: caller.userId,
            groupIds: await groupIdsOf(caller),
            scope: query.scope,
          },
          window,
          query.includeTotal
        );
  const page = dashboardsList.page(at, query, rows, (row) => row, total);
  const options = await around(caller, page.data);
  return {
    ...page,
    data: page.data.map((r) => dashboardSummary(r, options(r))),
  };
};

export const getDashboard = async (caller: Caller, id: string) =>
  present(caller, await findDashboardForViewer(caller, id));

// --- Panels --------------------------------------------------------------

/** A panel as a request gives it; a missing place is found by `placePanel`. */
export interface Place {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

/** The tab a panel goes on; the dashboard's first when left out. */
export interface OnTab {
  tabId?: string;
}

export type PanelInput =
  | ({
      kind: "own";
      savedQueryId: string;
      chart: ChartSettings;
      timeColumn?: string;
      title?: string;
    } & Place &
      OnTab)
  | ({ kind: "linked"; savedPanelId: string; title?: string } & Place & OnTab)
  | ({ kind: "section"; title: string; subtitle?: string } & Place & OnTab);

/** A panel of a replacement list that keeps its row: its place and title, and optionally a new tab or new settings (checked as `updatePanel` checks them). */
export interface ExistingPanelInput {
  id: string;
  tabId?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title?: string | null;
  subtitle?: string | null;
  savedQueryId?: string;
  chart?: ChartSettings;
  timeColumn?: string | null;
}

export type PanelReplacement = PanelInput | ExistingPanelInput;

const isExisting = (p: PanelReplacement): p is ExistingPanelInput => "id" in p;

/** A panel checked against the caller's own objects, not yet placed. */
interface Checked {
  /** The tab asked for, not yet checked against the dashboard's. */
  tabId?: string;
  place: Place;
  size: { w: number; h: number };
  data: Omit<DbPanelInput, "tabId" | "x" | "y" | "w" | "h">;
}

const FALLBACK_SIZE = { w: 6, h: 4 };

/** A section header's size when none is given: the whole width, one row. */
const SECTION_SIZE = { w: GRID_COLUMNS, h: 1 };

const SECTION_SETTINGS =
  "A section header has no saved query, chart or time column";

const NO_SUBTITLE = "Only a section header has a subtitle";

/**
 * That a section header's place, as far as it is given, spans the grid and
 * is at most `MAX_SECTION_HEIGHT` rows tall.
 */
const checkSectionPlace = (place: Place): void => {
  const problems = [
    ...(place.x !== undefined && place.x !== 0
      ? [{ setting: "x", problem: "not_full_width" }]
      : []),
    ...(place.w !== undefined && place.w !== GRID_COLUMNS
      ? [{ setting: "w", problem: "not_full_width" }]
      : []),
    ...(place.h !== undefined && place.h > MAX_SECTION_HEIGHT
      ? [{ setting: "h", problem: "section_too_tall" }]
      : []),
  ];
  if (problems.length > 0) {
    throw new InvalidPanelError(
      `A section header spans the grid (x is 0 and w is ${GRID_COLUMNS}) and is at most ${MAX_SECTION_HEIGHT} rows tall`,
      problems
    );
  }
};

const sizeOfChart = (chart: unknown) => {
  const type = (chart as { type?: unknown } | null)?.type;
  return typeof type === "string" && type in DEFAULT_SIZES
    ? DEFAULT_SIZES[type as ChartType]
    : FALLBACK_SIZE;
};

const NOT_AVAILABLE_QUERY = [
  { setting: "savedQuery", problem: "not_available" },
];

/**
 * That `chart` and `timeColumn` fit the saved query for the caller, who owns
 * the panel: it is visible to them (else the 404), reaches them, runs as
 * them with the time filter of the dashboard's range, and the chart fits what
 * it returns. Their own objects, so what is wrong is told: `invalid_panel`
 * with the problems, except a saved query they cannot run.
 */
export const checkOwnPanel = async (
  caller: Caller,
  access: CallerAccess,
  timeRange: TimeRangeKey | null,
  p: { savedQueryId: string | null; chart: unknown; timeColumn: string | null }
): Promise<SavedQuery> => {
  if (p.savedQueryId === null) {
    throw new InvalidPanelError(
      "The panel's saved query was deleted",
      NOT_AVAILABLE_QUERY
    );
  }
  const savedQuery = await findForViewer(
    caller,
    p.savedQueryId,
    access.groupIds
  );
  const decision = await decideNewPanel(caller, access, {
    savedQuery,
    chart: p.chart,
    timeColumn: p.timeColumn,
    timeRange,
  });
  switch (decision.state) {
    case "ok":
      return savedQuery;
    case "not_accessible":
      throw new SavedQueryNotAccessibleError();
    case "not_available":
      throw new InvalidPanelError(
        "This saved query is not available for dashboards",
        NOT_AVAILABLE_QUERY
      );
    default:
      throw new InvalidPanelError(
        "The panel's settings do not fit its saved query",
        decision.problems ?? []
      );
  }
};

/**
 * The saved panel a linked panel points at: the caller's own or shared with
 * them (else the 404), whose saved query still exists and reaches both the
 * caller and the saved panel's owner (else `invalid_panel`).
 */
const checkLinkedPanel = async (
  caller: Caller,
  access: CallerAccess,
  savedPanelId: string
): Promise<SavedPanel> => {
  const savedPanel = await db.savedPanels.findById(savedPanelId);
  if (
    !savedPanel ||
    (savedPanel.ownerId !== caller.userId &&
      !(
        await db.savedPanels.sharedWithAmong(
          [savedPanelId],
          caller.userId,
          access.groupIds
        )
      ).has(savedPanelId))
  ) {
    throw new NotFoundError("Saved panel not found");
  }
  const savedQuery =
    savedPanel.savedQueryId === null
      ? null
      : await db.savedQueries.findById(savedPanel.savedQueryId);
  const reach = (panelOwnerId: string) =>
    savedQuery !== null &&
    reaches({
      savedQuery,
      panelOwnerId,
      viewerOrganizationId: caller.organizationId,
    });
  if (!reach(caller.userId) || !reach(savedPanel.ownerId)) {
    throw new InvalidPanelError("This saved panel is not available", [
      { setting: "savedPanel", problem: "not_available" },
    ]);
  }
  return savedPanel;
};

const asJson = (chart: ChartSettings) =>
  chart as unknown as Prisma.InputJsonObject;

const checkPanels = async (
  caller: Caller,
  access: CallerAccess,
  timeRange: TimeRangeKey | null,
  inputs: readonly PanelInput[]
): Promise<Checked[]> => {
  const checked: Checked[] = [];
  for (const input of inputs) {
    const { x, y, w, h, title, tabId } = input;
    const place = { x, y, w, h };
    if (input.kind === "section") {
      checkSectionPlace(place);
      checked.push({
        tabId,
        place: { ...place, x: 0, w: GRID_COLUMNS },
        size: SECTION_SIZE,
        data: {
          kind: "section",
          title: input.title,
          subtitle: input.subtitle ?? null,
        },
      });
    } else if (input.kind === "own") {
      await checkOwnPanel(caller, access, timeRange, {
        savedQueryId: input.savedQueryId,
        chart: input.chart,
        timeColumn: input.timeColumn ?? null,
      });
      checked.push({
        tabId,
        place,
        size: DEFAULT_SIZES[input.chart.type],
        data: {
          kind: "own",
          title: title ?? null,
          savedQueryId: input.savedQueryId,
          chart: asJson(input.chart),
          timeColumn: input.timeColumn ?? null,
        },
      });
    } else {
      const savedPanel = await checkLinkedPanel(
        caller,
        access,
        input.savedPanelId
      );
      checked.push({
        tabId,
        place,
        size: sizeOfChart(savedPanel.chart),
        data: {
          kind: "linked",
          title: title ?? null,
          savedPanelId: savedPanel.id,
        },
      });
    }
  }
  return checked;
};

const UNKNOWN_TAB = [{ setting: "tabId", problem: "unknown_tab" }];

/**
 * The tab a panel goes on: the one asked for, which must be one of the
 * dashboard's `tabs` (else `invalid_panel`), or the first.
 */
const tabOf = (
  tabs: readonly DashboardTab[],
  requested: string | undefined
): string => {
  if (requested === undefined) return tabs[0]!.id;
  if (!tabs.some((t) => t.id === requested)) {
    throw new InvalidPanelError(
      "The tab is not one of this dashboard's",
      UNKNOWN_TAB
    );
  }
  return requested;
};

type TabCell = Cell & { tabId: string };

/** The checked panels with their tabs and places: the given ones, else the first free cell among those before on the same tab. */
const layOut = (
  existing: readonly TabCell[],
  checked: readonly Checked[],
  tabs: readonly DashboardTab[]
): DbPanelInput[] => {
  const cells = [...existing];
  return checked.map(({ place, size, data, tabId: requested }) => {
    const tabId = tabOf(tabs, requested);
    const positioned = place.x !== undefined && place.y !== undefined;
    const w =
      place.w ??
      (positioned ? Math.min(size.w, GRID_COLUMNS - place.x!) : size.w);
    const h = place.h ?? size.h;
    const at = positioned
      ? { x: place.x!, y: place.y! }
      : placePanel(
          cells.filter((c) => c.tabId === tabId),
          { w, h }
        );
    const cell = { ...at, w, h };
    cells.push({ ...cell, tabId });
    return { ...data, ...cell, tabId };
  });
};

/** A deleted saved query or saved panel between the check and the write. */
const orConflict = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (isForeignKeyConstraintError(err)) {
      throw new ConflictError(
        "A saved query or saved panel of a panel was deleted while saving; retry"
      );
    }
    throw err;
  }
};

// --- Dashboards ----------------------------------------------------------

export interface CreateDashboardInput {
  name: string;
  description?: string;
  timeRange?: TimeRangeKey | null;
  refreshSeconds?: number | null;
  theme?: DashboardTheme;
  panels?: PanelInput[];
}

/** Creates a dashboard for the caller, with its panels, each checked against their own saved queries and saved panels. */
export const prepareCreateDashboard = async (
  caller: Caller,
  input: CreateDashboardInput
): Promise<Prepared<Dashboard, DashboardOut>> => {
  if (input.panels?.some((p) => p.tabId !== undefined)) {
    // A new dashboard's one tab has no id yet.
    throw new InvalidPanelError(
      "A new dashboard's panels go on its one tab; leave tabId out",
      UNKNOWN_TAB
    );
  }
  const access = await loadAccess(caller);
  const checked = await checkPanels(
    caller,
    access,
    input.timeRange ?? null,
    input.panels ?? []
  );
  const write = async (tx: Prisma.TransactionClient) => {
    const row = await mapUniqueViolation(
      () =>
        db.dashboards.create(
          {
            ownerId: caller.userId,
            createdBy: caller.userId,
            updatedBy: caller.userId,
            name: input.name,
            description: input.description ?? "",
            timeRange: input.timeRange ?? null,
            refreshSeconds: input.refreshSeconds ?? null,
            theme: input.theme,
          },
          tx
        ),
      nameTaken(),
      "conflict"
    );
    const tab = await db.dashboards.addTab(
      row.id,
      { name: DEFAULT_TAB_NAME, position: 0 },
      tx
    );
    const panels = layOut([], checked, [tab]);
    if (panels.length > 0) {
      await orConflict(() => db.dashboards.replacePanels(tx, row.id, panels));
    }
    audit(tx, {
      action: AUDIT_EVENTS.dashboardCreated,
      resourceType: "dashboard",
      resourceId: row.id,
      actorId: caller.userId,
      metadata: { ...auditMetadata(row), panelCount: panels.length },
    });
    return row;
  };
  return { write, finish: (row) => presentById(caller, row.id) };
};

export interface UpdateDashboardInput {
  name?: string;
  description?: string;
  timeRange?: TimeRangeKey | null;
  refreshSeconds?: number | null;
  theme?: DashboardTheme;
  panels?: PanelReplacement[];
}

const CHANGEABLE = [
  "name",
  "description",
  "timeRange",
  "refreshSeconds",
  "theme",
  "panels",
] as const;

interface Replacement {
  kept: Array<{
    id: string;
    /** A new tab asked for; else it stays on its own. */
    tabId?: string;
    cell: Cell;
    changes: Prisma.DashboardPanelUpdateInput;
  }>;
  added: Checked[];
}

const TOO_MANY = [{ setting: "panels", problem: "too_many" }];

/**
 * A replacement list checked: an entry with an `id` keeps that panel's row
 * (an id not on this dashboard, or named twice, is `invalid_panel`), changing
 * only what it gives, and is asked nothing unless it gives a new saved query,
 * chart or time column; the others are new panels, checked as a new panel is.
 */
const checkReplacement = async (
  caller: Caller,
  access: CallerAccess,
  timeRange: TimeRangeKey | null,
  current: readonly DashboardPanel[],
  entries: readonly PanelReplacement[]
): Promise<Replacement> => {
  const byId = new Map(current.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const kept: Replacement["kept"] = [];
  const fresh: PanelInput[] = [];
  for (const entry of entries) {
    if (!isExisting(entry)) {
      fresh.push(entry);
      continue;
    }
    const panel = byId.get(entry.id);
    if (!panel || seen.has(entry.id)) {
      throw new InvalidPanelError(
        "A panel is not on this dashboard, or is named twice",
        [{ setting: "panels", problem: "unknown_panel" }]
      );
    }
    seen.add(entry.id);
    const settings =
      entry.savedQueryId !== undefined ||
      entry.chart !== undefined ||
      entry.timeColumn !== undefined;
    checkKindChanges(panel, entry, settings);
    if (settings) {
      await checkOwnPanel(caller, access, timeRange, {
        savedQueryId: entry.savedQueryId ?? panel.savedQueryId,
        chart: entry.chart ?? panel.chart,
        timeColumn:
          entry.timeColumn !== undefined ? entry.timeColumn : panel.timeColumn,
      });
    }
    kept.push({
      id: entry.id,
      tabId: entry.tabId,
      cell: { x: entry.x, y: entry.y, w: entry.w, h: entry.h },
      changes: {
        x: entry.x,
        y: entry.y,
        w: entry.w,
        h: entry.h,
        ...(entry.title !== undefined && { title: entry.title }),
        ...(entry.subtitle !== undefined && { subtitle: entry.subtitle }),
        ...(entry.savedQueryId !== undefined && {
          savedQuery: { connect: { id: entry.savedQueryId } },
        }),
        ...(entry.chart !== undefined && { chart: asJson(entry.chart) }),
        ...(entry.timeColumn !== undefined && {
          timeColumn: entry.timeColumn,
        }),
      },
    });
  }
  return {
    kept,
    added: await checkPanels(caller, access, timeRange, fresh),
  };
};

/** Under the dashboard's lock: drops the panels left out, updates the kept ones in place (ids and stored settings survive), adds the new. */
const applyReplacement = async (
  tx: Prisma.TransactionClient,
  dashboardId: string,
  replacement: Replacement
): Promise<void> => {
  const current = await db.dashboards.findWithPanels(dashboardId, tx);
  if (!current) throw notFound();
  const have = new Map(current.panels.map((p) => [p.id, p]));
  if (replacement.kept.some((k) => !have.has(k.id))) {
    throw new ConflictError(
      "The panels changed while saving; load them again and retry"
    );
  }
  const keep = new Set(replacement.kept.map((k) => k.id));
  for (const p of current.panels) {
    if (!keep.has(p.id)) await db.dashboards.removePanel(p.id, tx);
  }
  const cells: TabCell[] = [];
  for (const k of replacement.kept) {
    const tabId =
      k.tabId === undefined
        ? have.get(k.id)!.tabId
        : tabOf(current.tabs, k.tabId);
    await db.dashboards.updatePanelData(
      k.id,
      {
        ...k.changes,
        ...(k.tabId !== undefined && {
          tab: { connect: { id_dashboardId: { id: tabId, dashboardId } } },
        }),
      },
      tx
    );
    cells.push({ ...k.cell, tabId });
  }
  const laid = layOut(cells, replacement.added, current.tabs);
  for (const panel of laid)
    await db.dashboards.addPanel(dashboardId, panel, tx);
};

/** Changes the caller's own dashboard; `panels` replaces the whole list, in the same transaction. */
export const prepareUpdateDashboard = async (
  caller: Caller,
  id: string,
  patch: UpdateDashboardInput
): Promise<Prepared<void, DashboardOut>> => {
  const found = await findOwned(caller, id);
  const range =
    patch.timeRange !== undefined
      ? patch.timeRange
      : timeRangeOf(found.timeRange);
  const replacement = patch.panels
    ? await checkReplacement(
        caller,
        await loadAccess(caller),
        range,
        (await db.dashboards.findWithPanels(id))?.panels ?? [],
        patch.panels
      )
    : undefined;
  const write = async (tx: Prisma.TransactionClient) => {
    await db.dashboards.lockRow(tx, id);
    const current = await db.dashboards.findById(id, tx);
    if (!current || current.ownerId !== caller.userId) throw notFound();
    const updated = await mapUniqueViolation(
      () =>
        db.dashboards.update(
          id,
          {
            updatedBy: caller.userId,
            ...(patch.name !== undefined && { name: patch.name }),
            ...(patch.description !== undefined && {
              description: patch.description,
            }),
            ...(patch.timeRange !== undefined && {
              timeRange: patch.timeRange,
            }),
            ...(patch.refreshSeconds !== undefined && {
              refreshSeconds: patch.refreshSeconds,
            }),
            ...(patch.theme !== undefined && { theme: patch.theme }),
          },
          tx
        ),
      nameTaken(),
      "conflict"
    );
    if (replacement) {
      await orConflict(() => applyReplacement(tx, id, replacement));
    }
    audit(tx, {
      action: AUDIT_EVENTS.dashboardUpdated,
      resourceType: "dashboard",
      resourceId: id,
      actorId: caller.userId,
      metadata: {
        ...auditMetadata(updated),
        ...(patch.name !== undefined &&
          patch.name !== current.name && { previousName: current.name }),
        changed: CHANGEABLE.filter((field) => patch[field] !== undefined),
        ...(replacement && {
          panelCount: replacement.kept.length + replacement.added.length,
        }),
      },
    });
  };
  return { write, finish: () => presentById(caller, id) };
};

/** Deletes a dashboard: its owner may, and so may a holder of `zeteo.dashboards.write`. Anyone else is told it does not exist. */
export const prepareDeleteDashboard = async (
  caller: Caller,
  id: string
): Promise<Prepared<void>> => {
  const found = await db.dashboards.findById(id);
  if (!found || !mayManage(caller, found, DASHBOARDS_WRITE)) throw notFound();
  const write = async (tx: Prisma.TransactionClient) => {
    await db.dashboards.lockRow(tx, id);
    const current = await db.dashboards.findById(id, tx);
    if (!current) throw notFound();
    await db.dashboards.remove(id, tx);
    audit(tx, {
      action: AUDIT_EVENTS.dashboardDeleted,
      resourceType: "dashboard",
      resourceId: id,
      actorId: caller.userId,
      metadata: auditMetadata(current),
    });
  };
  return { write, finish: async () => {} };
};

/** The caller's own copy of a dashboard they can see: the same panels, each decided for them as they look. */
export const prepareCopyDashboard = async (
  caller: Caller,
  id: string,
  name: string
): Promise<Prepared<Dashboard, DashboardOut>> => {
  const source = await findDashboardForViewer(caller, id);
  const panels: DbPanelInput[] = source.panels.map((p) => ({
    tabId: p.tabId,
    kind: p.kind,
    x: p.x,
    y: p.y,
    w: p.w,
    h: p.h,
    title: p.title,
    subtitle: p.subtitle,
    savedQueryId: p.savedQueryId,
    savedPanelId: p.savedPanelId,
    chart: p.chart === null ? null : (p.chart as Prisma.InputJsonValue),
    timeColumn: p.timeColumn,
  }));
  const write = async (tx: Prisma.TransactionClient) => {
    const row = await mapUniqueViolation(
      () =>
        db.dashboards.create(
          {
            ownerId: caller.userId,
            createdBy: caller.userId,
            updatedBy: caller.userId,
            name,
            description: source.description,
            timeRange: source.timeRange,
            refreshSeconds: source.refreshSeconds,
            theme: source.theme,
          },
          tx
        ),
      nameTaken(),
      "conflict"
    );
    // The copy's tabs in the same order, each panel on its tab's copy.
    const tabIds = new Map<string, string>();
    for (const tab of source.tabs) {
      const made = await db.dashboards.addTab(
        row.id,
        { name: tab.name, position: tab.position },
        tx
      );
      tabIds.set(tab.id, made.id);
    }
    if (panels.length > 0) {
      await orConflict(() =>
        db.dashboards.replacePanels(
          tx,
          row.id,
          panels.map((p) => ({ ...p, tabId: tabIds.get(p.tabId)! }))
        )
      );
    }
    audit(tx, {
      action: AUDIT_EVENTS.dashboardCopied,
      resourceType: "dashboard",
      resourceId: row.id,
      actorId: caller.userId,
      metadata: {
        ...auditMetadata(row),
        copiedFrom: source.id,
        tabCount: source.tabs.length,
        panelCount: panels.length,
      },
    });
    return row;
  };
  return { write, finish: (row) => presentById(caller, row.id) };
};

// --- One panel -----------------------------------------------------------

/** The panel as the caller sees it, decided with the rest of its dashboard. */
const presentPanel = async (
  caller: Caller,
  dashboardId: string,
  panelId: string
) => {
  const row = await db.dashboards.findWithPanels(dashboardId);
  const panel = row?.panels.find((p) => p.id === panelId);
  if (!row || !panel) throw notFound();
  const decisions = await decidePanels(caller, row, timeRangeOf(row.timeRange));
  return panelView(panel, decisions.get(panelId));
};

type PanelOut = Awaited<ReturnType<typeof presentPanel>>;

/** A `zeteo.dashboard.updated` entry for a change to the dashboard's panels or tabs alone. */
export const partAudit = (
  caller: Caller,
  row: Dashboard,
  part: "panels" | "tabs",
  extra: Record<string, unknown>
) => ({
  action: AUDIT_EVENTS.dashboardUpdated,
  resourceType: "dashboard",
  resourceId: row.id,
  actorId: caller.userId,
  metadata: { ...auditMetadata(row), changed: [part], ...extra },
});

const panelAudit = (
  caller: Caller,
  row: Dashboard,
  extra: Record<string, unknown>
) => partAudit(caller, row, "panels", extra);

/** Adds a panel to the caller's own dashboard, in the first free cell unless it has a place. */
export const prepareAddPanel = async (
  caller: Caller,
  dashboardId: string,
  input: PanelInput
): Promise<Prepared<DashboardPanel, PanelOut>> => {
  const found = await findOwned(caller, dashboardId);
  const [checked] = await checkPanels(
    caller,
    await loadAccess(caller),
    timeRangeOf(found.timeRange),
    [input]
  );
  const write = async (tx: Prisma.TransactionClient) => {
    await db.dashboards.lockRow(tx, dashboardId);
    const current = await db.dashboards.findWithPanels(dashboardId, tx);
    if (!current || current.ownerId !== caller.userId) throw notFound();
    if (current.panels.length >= MAX_PANELS) {
      throw new InvalidPanelError(
        `A dashboard holds at most ${MAX_PANELS} panels`,
        TOO_MANY
      );
    }
    const [laid] = layOut(current.panels, [checked!], current.tabs);
    const added = await orConflict(() =>
      db.dashboards.addPanel(dashboardId, laid!, tx)
    );
    await db.dashboards.touch(dashboardId, caller.userId, tx);
    audit(tx, panelAudit(caller, current, { panelAdded: added.id }));
    return added;
  };
  return {
    write,
    finish: (panel) => presentPanel(caller, dashboardId, panel.id),
  };
};

export interface UpdatePanelInput extends Place {
  /** Moves it to that tab: to the first free cell there unless `x` and `y` are given. */
  tabId?: string;
  title?: string | null;
  subtitle?: string | null;
  savedQueryId?: string;
  chart?: ChartSettings;
  timeColumn?: string | null;
}

const NO_OWN_SETTINGS =
  "A linked panel has no chart settings of its own; change the saved panel";

/**
 * What a change may not do for the panel's kind: a linked panel has no
 * settings of its own and a section header none at all; a section header
 * keeps its title and its full width, and only it has a subtitle.
 */
const checkKindChanges = (
  panel: DashboardPanel,
  patch: Place & { title?: string | null; subtitle?: string | null },
  changesSettings: boolean
): void => {
  if (panel.kind === "section") {
    if (changesSettings) {
      throw new BadRequestError("invalid_panel", SECTION_SETTINGS);
    }
    if (patch.title === null) {
      throw new InvalidPanelError("A section header needs a title", [
        { setting: "title", problem: "required" },
      ]);
    }
    checkSectionPlace(patch);
    return;
  }
  if (changesSettings && panel.kind === "linked") {
    throw new BadRequestError("invalid_panel", NO_OWN_SETTINGS);
  }
  if (patch.subtitle !== undefined && patch.subtitle !== null) {
    throw new BadRequestError("invalid_panel", NO_SUBTITLE);
  }
};

/**
 * Changes a panel of the caller's own dashboard. A new saved query, chart or
 * time column is checked as a new panel is; a title or place changes without
 * asking whether the caller can run it.
 */
export const prepareUpdatePanel = async (
  caller: Caller,
  dashboardId: string,
  panelId: string,
  patch: UpdatePanelInput
): Promise<Prepared<void, PanelOut>> => {
  const found = await findOwned(caller, dashboardId);
  const panels =
    (await db.dashboards.findWithPanels(dashboardId))?.panels ?? [];
  const panel = panels.find((p) => p.id === panelId);
  if (!panel) throw notFound();
  const changesSettings =
    patch.savedQueryId !== undefined ||
    patch.chart !== undefined ||
    patch.timeColumn !== undefined;
  checkKindChanges(panel, patch, changesSettings);
  const cell = {
    x: patch.x ?? panel.x,
    y: patch.y ?? panel.y,
    w: patch.w ?? panel.w,
    h: patch.h ?? panel.h,
  };
  if (cell.x + cell.w > GRID_COLUMNS) {
    throw new BadRequestError(
      "invalid_panel",
      `A panel must fit the grid: x + w is at most ${GRID_COLUMNS}`
    );
  }
  if (changesSettings) {
    await checkOwnPanel(
      caller,
      await loadAccess(caller),
      timeRangeOf(found.timeRange),
      {
        savedQueryId: patch.savedQueryId ?? panel.savedQueryId,
        chart: patch.chart ?? panel.chart,
        timeColumn:
          patch.timeColumn !== undefined ? patch.timeColumn : panel.timeColumn,
      }
    );
  }
  const write = async (tx: Prisma.TransactionClient) => {
    await db.dashboards.lockRow(tx, dashboardId);
    const current = await db.dashboards.findWithPanels(dashboardId, tx);
    const now = current?.panels.find((p) => p.id === panelId);
    if (!current || current.ownerId !== caller.userId || !now) {
      throw notFound();
    }
    const tabId =
      patch.tabId === undefined ? now.tabId : tabOf(current.tabs, patch.tabId);
    const moved = tabId !== now.tabId;
    // Moved to another tab without a place: the first free cell there.
    const at =
      moved && patch.x === undefined
        ? placePanel(
            current.panels.filter((p) => p.tabId === tabId),
            cell
          )
        : {};
    await orConflict(() =>
      db.dashboards.updatePanel(
        panelId,
        {
          ...cell,
          ...at,
          ...(moved && { tabId }),
          ...(patch.title !== undefined && { title: patch.title }),
          ...(patch.subtitle !== undefined && { subtitle: patch.subtitle }),
          ...(patch.savedQueryId !== undefined && {
            savedQueryId: patch.savedQueryId,
          }),
          ...(patch.chart !== undefined && { chart: asJson(patch.chart) }),
          ...(patch.timeColumn !== undefined && {
            timeColumn: patch.timeColumn,
          }),
        },
        tx
      )
    );
    await db.dashboards.touch(dashboardId, caller.userId, tx);
    audit(
      tx,
      panelAudit(caller, current, {
        panelChanged: panelId,
        ...(moved && { movedToTab: tabId }),
      })
    );
  };
  return { write, finish: () => presentPanel(caller, dashboardId, panelId) };
};

/** Removes a panel of the caller's own dashboard. */
export const prepareRemovePanel = async (
  caller: Caller,
  dashboardId: string,
  panelId: string
): Promise<Prepared<void>> => {
  await findOwned(caller, dashboardId);
  const write = async (tx: Prisma.TransactionClient) => {
    await db.dashboards.lockRow(tx, dashboardId);
    const current = await db.dashboards.findWithPanels(dashboardId, tx);
    if (
      !current ||
      current.ownerId !== caller.userId ||
      !current.panels.some((p) => p.id === panelId)
    ) {
      throw notFound();
    }
    await db.dashboards.removePanel(panelId, tx);
    await db.dashboards.touch(dashboardId, caller.userId, tx);
    audit(tx, panelAudit(caller, current, { panelRemoved: panelId }));
  };
  return { write, finish: async () => {} };
};

/**
 * Detaches a linked panel of the caller's own dashboard: it becomes an own
 * panel with the saved panel's saved query, chart and time column, keeping
 * its id, place and title (the saved panel's name when it had none). A panel
 * that is not linked, or whose saved panel the caller cannot run as it is, is
 * `invalid_panel`: there is nothing sound to copy.
 */
export const prepareDetachPanel = async (
  caller: Caller,
  dashboardId: string,
  panelId: string
): Promise<Prepared<void, PanelOut>> => {
  const found = await findOwned(caller, dashboardId);
  const row = await db.dashboards.findWithPanels(dashboardId);
  const panel = row?.panels.find((p) => p.id === panelId);
  if (!row || !panel) throw notFound();
  if (panel.kind !== "linked") {
    throw new BadRequestError("invalid_panel", "This panel is not linked");
  }
  const decision = (
    await decidePanels(caller, row, timeRangeOf(found.timeRange))
  ).get(panelId)!;
  if (decision.state !== "ok" || !decision.savedPanel) {
    throw new InvalidPanelError(
      decision.message ?? "This panel cannot be detached",
      decision.problems ?? [{ setting: "savedPanel", problem: decision.state }]
    );
  }
  const { savedPanel, savedQuery } = decision;
  const write = async (tx: Prisma.TransactionClient) => {
    await db.dashboards.lockRow(tx, dashboardId);
    const current = await db.dashboards.findWithPanels(dashboardId, tx);
    const now = current?.panels.find((p) => p.id === panelId);
    if (!current || current.ownerId !== caller.userId || !now) {
      throw notFound();
    }
    if (now.kind !== "linked" || now.savedPanelId !== savedPanel.id) {
      throw new ConflictError(
        "The panel changed while detaching; load it again and retry"
      );
    }
    await orConflict(() =>
      db.dashboards.updatePanel(
        panelId,
        {
          kind: "own",
          savedPanelId: null,
          savedQueryId: savedQuery.id,
          chart: savedPanel.chart as Prisma.InputJsonValue,
          timeColumn: savedPanel.timeColumn,
          title: now.title ?? savedPanel.name,
        },
        tx
      )
    );
    await db.dashboards.touch(dashboardId, caller.userId, tx);
    audit(
      tx,
      panelAudit(caller, current, {
        panelDetached: panelId,
        savedPanelId: savedPanel.id,
      })
    );
  };
  return { write, finish: () => presentPanel(caller, dashboardId, panelId) };
};

// --- Shares and transfer -------------------------------------------------

/**
 * The dashboard, when the caller may manage it with `permission`. One they
 * may see but not change (`zeteo.dashboards.read` alone, for a change) is a
 * 403; anyone else, a recipient included, gets the one 404.
 */
const findManaged = async (
  caller: Caller,
  id: string,
  permission: ManagePermission
): Promise<Dashboard> => {
  const row = await db.dashboards.findById(id);
  if (!row) throw notFound();
  if (mayManage(caller, row, permission)) return row;
  if (hasPermission(caller.permissions, DASHBOARDS_READ)) {
    throw new ForbiddenError(`Requires the ${permission} permission`);
  }
  throw notFound();
};

/** Locks the dashboard and reads it again: the 404 if it is gone, or if the caller may no longer manage it. */
const lockManaged = async (
  tx: Prisma.TransactionClient,
  caller: Caller,
  id: string
): Promise<Dashboard> => {
  await db.dashboards.lockRow(tx, id);
  const current = await db.dashboards.findById(id, tx);
  if (!current || !mayManage(caller, current, DASHBOARDS_WRITE)) {
    throw notFound();
  }
  return current;
};

const shareViewsOf = async (id: string): Promise<ShareView[]> =>
  shareViews(await db.dashboards.listShares(id));

/** The dashboard's shares: for its owner, or a holder of `zeteo.dashboards.read`. */
export const listShares = async (
  caller: Caller,
  id: string
): Promise<ShareView[]> => {
  const row = await findManaged(caller, id, DASHBOARDS_READ);
  return shareViewsOf(row.id);
};

/**
 * Makes the dashboard's shares exactly `principals`: for its owner, or a
 * holder of `zeteo.dashboards.write`. Every group being added must be global
 * or of the caller's signed-in organization. Recipients' access to the panels
 * is not checked: each panel decides as they look.
 */
export const prepareReplaceShares = async (
  caller: Caller,
  id: string,
  principals: SharePrincipal[]
): Promise<Prepared<void, { data: ShareView[] }>> => {
  const found = await findManaged(caller, id, DASHBOARDS_WRITE);
  if (includesOwner(principals, found.ownerId)) throw ownerShareError(NOUN);
  const existing = await db.dashboards.listShares(id);
  // Tereo is asked here, before the transaction.
  const newGroups = await checkNewGroups(
    caller,
    principals,
    idsOfType(existing, "group")
  );
  const write = async (tx: Prisma.TransactionClient) => {
    const current = await lockManaged(tx, caller, id);
    if (includesOwner(principals, current.ownerId)) {
      throw ownerShareError(NOUN);
    }
    const changes = await db.dashboards.replaceShares(
      tx,
      id,
      principals,
      caller.userId
    );
    // A group removed by someone else meanwhile would be added here unchecked.
    assertGroupsChecked(changes.added, newGroups);
    if (changes.added.length > 0 || changes.removed.length > 0) {
      audit(tx, {
        action: AUDIT_EVENTS.dashboardShared,
        resourceType: "dashboard",
        resourceId: id,
        actorId: caller.userId,
        metadata: {
          ...auditMetadata(current),
          added: changes.added,
          removed: changes.removed,
        },
      });
    }
  };
  return { write, finish: async () => ({ data: await shareViewsOf(id) }) };
};

/**
 * Makes `userId` the dashboard's owner: for its owner, or a holder of
 * `zeteo.dashboards.write`. A service account cannot own one handed over, and
 * the new owner must not already have one of that name. With `keepAccess`,
 * the previous owner keeps a direct share.
 */
export const prepareTransferDashboard = async (
  caller: Caller,
  id: string,
  { userId, keepAccess }: { userId: string; keepAccess: boolean }
): Promise<Prepared<void, DashboardOut>> => {
  const found = await findManaged(caller, id, DASHBOARDS_WRITE);
  if (found.ownerId === userId) throw alreadyOwnerError(NOUN);
  // Tereo is asked here, before the transaction.
  await checkTransferTarget(userId, NOUN);
  const write = async (tx: Prisma.TransactionClient) => {
    const current = await lockManaged(tx, caller, id);
    if (current.ownerId === userId) throw alreadyOwnerError(NOUN);
    const updated = await mapUniqueViolation(
      () =>
        db.dashboards.transfer(
          tx,
          id,
          userId,
          keepAccess ? current.ownerId : null,
          caller.userId
        ),
      transferNameTaken(NOUN),
      "conflict"
    );
    audit(tx, {
      action: AUDIT_EVENTS.dashboardTransferred,
      resourceType: "dashboard",
      resourceId: id,
      actorId: caller.userId,
      metadata: {
        ...auditMetadata(updated),
        from: current.ownerId,
        to: userId,
        keepAccess,
      },
    });
  };
  return { write, finish: () => presentById(caller, id) };
};
