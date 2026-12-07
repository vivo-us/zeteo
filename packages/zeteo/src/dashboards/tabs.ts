import type { DashboardTab } from "../../prisma/generated/client/index.js";
import type { DashboardWithPanels } from "../utils/db/dashboards.js";
import { findOwned, notFound, partAudit } from "./service.js";
import { mapUniqueViolation } from "../utils/prismaErrors.js";
import { tabView, type TabView } from "../views/dashboard.js";
import { db, type Prisma } from "../utils/db/index.js";
import type { Prepared } from "../sharing/prepared.js";
import type { Caller } from "../middleware/auth.js";
import { audit } from "../utils/transaction.js";
import { MAX_TABS, moveTo } from "./layout.js";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "../utils/errors.js";

// A dashboard's tabs: pages of panels, each with its own grid. A dashboard
// always has one; changing them is its owner's alone, as for its panels.

const tabNotFound = () => new NotFoundError("Tab not found");

const NAME_TAKEN =
  "This dashboard already has a tab with this name; names are unique whatever their case";

/** Locks the caller's own dashboard and reads it with its tabs and panels: the 404 if it is gone or no longer theirs. */
const lockOwned = async (
  tx: Prisma.TransactionClient,
  caller: Caller,
  dashboardId: string
): Promise<DashboardWithPanels> => {
  await db.dashboards.lockRow(tx, dashboardId);
  const current = await db.dashboards.findWithPanels(dashboardId, tx);
  if (!current || current.ownerId !== caller.userId) throw notFound();
  return current;
};

const tabIn = (current: DashboardWithPanels, tabId: string): DashboardTab => {
  const tab = current.tabs.find((t) => t.id === tabId);
  if (!tab) throw tabNotFound();
  return tab;
};

/** The tab as it is now, after the change committed. */
const presentTab = async (
  dashboardId: string,
  tabId: string
): Promise<TabView> => {
  const row = await db.dashboards.findWithPanels(dashboardId);
  const tab = row?.tabs.find((t) => t.id === tabId);
  if (!tab) throw tabNotFound();
  return tabView(tab);
};

export interface AddTabInput {
  name: string;
  /** Where among the tabs, from 0; at the end when left out (or past it). */
  position?: number;
}

/** Adds an empty tab to the caller's own dashboard. A dashboard has at most `MAX_TABS`. */
export const prepareAddTab = async (
  caller: Caller,
  dashboardId: string,
  input: AddTabInput
): Promise<Prepared<DashboardTab, TabView>> => {
  await findOwned(caller, dashboardId);
  const write = async (tx: Prisma.TransactionClient) => {
    const current = await lockOwned(tx, caller, dashboardId);
    if (current.tabs.length >= MAX_TABS) {
      throw new BadRequestError(
        "too_many_tabs",
        `A dashboard has at most ${MAX_TABS} tabs`
      );
    }
    const tab = await mapUniqueViolation(
      () =>
        db.dashboards.addTab(
          dashboardId,
          { name: input.name, position: current.tabs.length },
          tx
        ),
      NAME_TAKEN,
      "tab_name_taken"
    );
    if (input.position !== undefined) {
      const all = [...current.tabs, tab];
      await db.dashboards.orderTabs(
        all,
        moveTo(
          all.map((t) => t.id),
          tab.id,
          input.position
        ),
        tx
      );
    }
    await db.dashboards.touch(dashboardId, caller.userId, tx);
    audit(
      tx,
      partAudit(caller, current, "tabs", {
        tabAdded: tab.id,
        tabName: tab.name,
      })
    );
    return tab;
  };
  return { write, finish: (tab) => presentTab(dashboardId, tab.id) };
};

export interface UpdateTabInput {
  name?: string;
  /** Moves it to this place among the tabs, from 0 (past the end is the end). */
  position?: number;
}

/** Renames or moves a tab of the caller's own dashboard. */
export const prepareUpdateTab = async (
  caller: Caller,
  dashboardId: string,
  tabId: string,
  patch: UpdateTabInput
): Promise<Prepared<void, TabView>> => {
  await findOwned(caller, dashboardId);
  const write = async (tx: Prisma.TransactionClient) => {
    const current = await lockOwned(tx, caller, dashboardId);
    const tab = tabIn(current, tabId);
    if (patch.name !== undefined && patch.name !== tab.name) {
      await mapUniqueViolation(
        () => db.dashboards.renameTab(tabId, patch.name!, tx),
        NAME_TAKEN,
        "tab_name_taken"
      );
    }
    if (patch.position !== undefined) {
      await db.dashboards.orderTabs(
        current.tabs,
        moveTo(
          current.tabs.map((t) => t.id),
          tabId,
          patch.position
        ),
        tx
      );
    }
    await db.dashboards.touch(dashboardId, caller.userId, tx);
    audit(
      tx,
      partAudit(caller, current, "tabs", {
        tabChanged: tabId,
        tabName: patch.name ?? tab.name,
        ...(patch.name !== undefined &&
          patch.name !== tab.name && { previousTabName: tab.name }),
        ...(patch.position !== undefined && { position: patch.position }),
      })
    );
  };
  return { write, finish: () => presentTab(dashboardId, tabId) };
};

/** Deletes a tab of the caller's own dashboard with its panels; its last tab stays (`409 last_tab`). */
export const prepareRemoveTab = async (
  caller: Caller,
  dashboardId: string,
  tabId: string
): Promise<Prepared<void>> => {
  await findOwned(caller, dashboardId);
  const write = async (tx: Prisma.TransactionClient) => {
    const current = await lockOwned(tx, caller, dashboardId);
    const tab = tabIn(current, tabId);
    if (current.tabs.length === 1) {
      throw new ConflictError(
        "A dashboard keeps at least one tab; delete the dashboard instead",
        "last_tab"
      );
    }
    const panelsRemoved = current.panels.filter(
      (p) => p.tabId === tabId
    ).length;
    await db.dashboards.removeTab(tabId, tx);
    const rest = current.tabs.filter((t) => t.id !== tabId);
    await db.dashboards.orderTabs(
      rest,
      rest.map((t) => t.id),
      tx
    );
    await db.dashboards.touch(dashboardId, caller.userId, tx);
    audit(
      tx,
      partAudit(caller, current, "tabs", {
        tabRemoved: tabId,
        tabName: tab.name,
        panelsRemoved,
      })
    );
  };
  return { write, finish: async () => {} };
};
