import { Prisma as PrismaRuntime } from "../../../prisma/generated/client/index.js";
import { diffPrincipals } from "../../sharing/principals.js";
import { prisma, type Prisma } from "./prisma.js";
import type { ListWindow } from "../cursor.js";
import type { Principal } from "./grants.js";
import type {
  DashboardTheme,
  PanelKind,
  Dashboard,
  DashboardPanel,
  DashboardShare,
  DashboardTab,
} from "../../../prisma/generated/client/index.js";

/** The client or the open transaction a repository function runs on. */
type Db = Prisma.TransactionClient | typeof prisma;

export interface DashboardInput {
  ownerId: string;
  createdBy: string;
  updatedBy: string;
  name: string;
  description: string;
  timeRange?: string | null;
  refreshSeconds?: number | null;
  theme?: DashboardTheme;
}

export type DashboardChanges = Partial<
  Omit<DashboardInput, "ownerId" | "createdBy" | "updatedBy">
> & { updatedBy: string };

/** A panel as written: its tab, its place in the tab's grid and what it shows. */
export interface PanelInput {
  tabId: string;
  kind: PanelKind;
  x: number;
  y: number;
  w: number;
  h: number;
  title?: string | null;
  subtitle?: string | null;
  savedQueryId?: string | null;
  savedPanelId?: string | null;
  chart?: Prisma.InputJsonValue | null;
  timeColumn?: string | null;
}

export type PanelChanges = Partial<PanelInput>;

/** A dashboard with its tabs in order and its panels (of every tab) in reading order. */
export type DashboardWithPanels = Dashboard & {
  tabs: DashboardTab[];
  panels: DashboardPanel[];
};

const chartData = (chart: Prisma.InputJsonValue | null | undefined) =>
  chart === undefined
    ? {}
    : { chart: chart === null ? PrismaRuntime.DbNull : chart };

const panelChanges = ({ chart, ...rest }: PanelChanges) => ({
  ...rest,
  ...chartData(chart),
});

const panelData = ({ chart, ...rest }: PanelInput) => ({
  ...rest,
  ...chartData(chart),
});

export const findById = (
  id: string,
  tx: Db = prisma
): Promise<Dashboard | null> => tx.dashboard.findUnique({ where: { id } });

/**
 * The rows a list window reads (one past the page), and the count of those the
 * filters match. `"mine"` is what `userId` owns; `"shared"` is what is shared
 * with the user or with any of their groups, never what they own.
 */
export const listVisibleTo = async (
  options: {
    userId: string;
    groupIds: string[];
    scope: "mine" | "shared";
  },
  window: ListWindow,
  count = false,
  tx: Db = prisma
): Promise<{ rows: Dashboard[]; total?: number }> => {
  const { userId, groupIds, scope } = options;
  const reaching: Prisma.DashboardShareWhereInput = {
    OR: [
      { principalType: "user", principalId: userId },
      ...(groupIds.length > 0
        ? [{ principalType: "group" as const, principalId: { in: groupIds } }]
        : []),
    ],
  };
  const scoped: Prisma.DashboardWhereInput =
    scope === "mine"
      ? { ownerId: userId }
      : { ownerId: { not: userId }, shares: { some: reaching } };
  const [rows, total] = await Promise.all([
    tx.dashboard.findMany({
      where: { AND: [scoped, window.where] },
      orderBy: window.orderBy as Prisma.DashboardOrderByWithRelationInput[],
      take: window.take,
    }),
    count
      ? tx.dashboard.count({ where: { AND: [scoped, window.countWhere] } })
      : undefined,
  ]);
  return { rows, total };
};

/** Every one the list window reads (one past the page), and the count of those the filters match. */
export const listAll = async (
  window: ListWindow,
  count = false,
  tx: Db = prisma
): Promise<{ rows: Dashboard[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    tx.dashboard.findMany({
      where: window.where,
      orderBy: window.orderBy as Prisma.DashboardOrderByWithRelationInput[],
      take: window.take,
    }),
    count ? tx.dashboard.count({ where: window.countWhere }) : undefined,
  ]);
  return { rows, total };
};

const TAB_ORDER = [{ position: "asc" as const }, { id: "asc" as const }];

const PANEL_ORDER = [
  { y: "asc" as const },
  { x: "asc" as const },
  { id: "asc" as const },
];

/** The dashboard with its tabs in order and its panels in reading order (top to bottom, left to right). */
export const findWithPanels = (
  id: string,
  tx: Db = prisma
): Promise<DashboardWithPanels | null> =>
  tx.dashboard.findUnique({
    where: { id },
    include: {
      tabs: { orderBy: TAB_ORDER },
      panels: { orderBy: PANEL_ORDER },
    },
  });

export const create = (
  data: DashboardInput,
  tx: Db = prisma
): Promise<Dashboard> => tx.dashboard.create({ data });

export const update = (
  id: string,
  data: DashboardChanges,
  tx: Db = prisma
): Promise<Dashboard> => tx.dashboard.update({ where: { id }, data });

/** Records `updatedBy` as the dashboard's last editor, for a change to its panels. */
export const touch = async (
  id: string,
  updatedBy: string,
  tx: Db = prisma
): Promise<void> => {
  await tx.dashboard.update({ where: { id }, data: { updatedBy } });
};

/** Deletes the dashboard; its panels and shares go with it, and the runs that came from it keep their record with no link. */
export const remove = (id: string, tx: Db = prisma): Promise<Dashboard> =>
  tx.dashboard.delete({ where: { id } });

/** Makes the dashboard's panels exactly `panels`, in a new set of rows. */
export const replacePanels = async (
  tx: Db,
  dashboardId: string,
  panels: PanelInput[]
): Promise<DashboardPanel[]> => {
  await tx.dashboardPanel.deleteMany({ where: { dashboardId } });
  if (panels.length > 0) {
    await tx.dashboardPanel.createMany({
      data: panels.map((p) => ({ dashboardId, ...panelData(p) })),
    });
  }
  return tx.dashboardPanel.findMany({
    where: { dashboardId },
    orderBy: PANEL_ORDER,
  });
};

export const addPanel = (
  dashboardId: string,
  panel: PanelInput,
  tx: Db = prisma
): Promise<DashboardPanel> =>
  tx.dashboardPanel.create({ data: { dashboardId, ...panelData(panel) } });

export const updatePanel = (
  id: string,
  changes: PanelChanges,
  tx: Db = prisma
): Promise<DashboardPanel> =>
  tx.dashboardPanel.update({ where: { id }, data: panelChanges(changes) });

/** Updates a panel with Prisma update data as given (a panel replacement's kept panels). */
export const updatePanelData = (
  id: string,
  data: Prisma.DashboardPanelUpdateInput,
  tx: Db = prisma
): Promise<DashboardPanel> => tx.dashboardPanel.update({ where: { id }, data });

/** Adds a tab to the dashboard at `position` (the caller shifts the others first). */
export const addTab = (
  dashboardId: string,
  tab: { name: string; position: number },
  tx: Db = prisma
): Promise<DashboardTab> =>
  tx.dashboardTab.create({ data: { dashboardId, ...tab } });

export const renameTab = (
  id: string,
  name: string,
  tx: Db = prisma
): Promise<DashboardTab> =>
  tx.dashboardTab.update({ where: { id }, data: { name } });

/** Gives the dashboard's tabs the positions of their order in `ids`, writing only those that change. */
export const orderTabs = async (
  current: readonly DashboardTab[],
  ids: readonly string[],
  tx: Db = prisma
): Promise<void> => {
  const at = new Map(current.map((t) => [t.id, t.position]));
  for (const [position, id] of ids.entries()) {
    if (at.get(id) !== position) {
      await tx.dashboardTab.update({ where: { id }, data: { position } });
    }
  }
};

/** Deletes a tab; its panels go with it. */
export const removeTab = (id: string, tx: Db = prisma): Promise<DashboardTab> =>
  tx.dashboardTab.delete({ where: { id } });

/** Locks the dashboard's row until the transaction ends. */
export const lockRow = async (
  tx: Prisma.TransactionClient,
  id: string
): Promise<void> => {
  await tx.$queryRaw`SELECT "id" FROM "dashboards"."dashboards" WHERE "id" = ${id}::uuid FOR UPDATE`;
};

export const removePanel = (
  id: string,
  tx: Db = prisma
): Promise<DashboardPanel> => tx.dashboardPanel.delete({ where: { id } });

/** How many dashboards have a panel on the saved query (a dashboard counts once, however many panels). */
export const countUsingSavedQuery = async (
  savedQueryId: string,
  tx: Db = prisma
): Promise<number> =>
  (
    await tx.dashboardPanel.findMany({
      where: { savedQueryId },
      distinct: ["dashboardId"],
      select: { dashboardId: true },
    })
  ).length;

/** How many dashboards have a panel linked to the saved panel (a dashboard counts once). */
export const countUsingSavedPanel = async (
  savedPanelId: string,
  tx: Db = prisma
): Promise<number> =>
  (
    await tx.dashboardPanel.findMany({
      where: { savedPanelId },
      distinct: ["dashboardId"],
      select: { dashboardId: true },
    })
  ).length;

/** The dashboards with a panel on the saved query, each once (for an admin). */
export const listUsingSavedQuery = async (
  savedQueryId: string,
  tx: Db = prisma
): Promise<Dashboard[]> =>
  tx.dashboard.findMany({
    where: { panels: { some: { savedQueryId } } },
    orderBy: { id: "desc" },
  });

/** Makes the shares exactly `principals`; resolves who was added and who removed. Shares already there keep their `createdBy` and `createdAt`. */
export const replaceShares = async (
  tx: Db,
  dashboardId: string,
  principals: Principal[],
  createdBy: string
): Promise<{ added: Principal[]; removed: Principal[] }> => {
  const existing = await tx.dashboardShare.findMany({ where: { dashboardId } });
  const { added, removed } = diffPrincipals(
    existing.map((s) => ({ type: s.principalType, id: s.principalId })),
    principals
  );
  if (removed.length > 0) {
    await tx.dashboardShare.deleteMany({
      where: {
        dashboardId,
        OR: removed.map((p) => ({ principalType: p.type, principalId: p.id })),
      },
    });
  }
  if (added.length > 0) {
    await tx.dashboardShare.createMany({
      data: added.map((p) => ({
        dashboardId,
        principalType: p.type,
        principalId: p.id,
        createdBy,
      })),
    });
  }
  return { added, removed };
};

export const listShares = (
  id: string,
  tx: Db = prisma
): Promise<DashboardShare[]> =>
  tx.dashboardShare.findMany({
    where: { dashboardId: id },
    orderBy: [{ createdAt: "asc" }, { principalId: "asc" }],
  });

/**
 * Hands it to `newOwnerId`. `keepAccessFor` (the previous owner) gets a user
 * share so they keep reading it, or null for none. A share the new owner held
 * is dropped, as an owner needs none.
 */
export const transfer = async (
  tx: Db,
  id: string,
  newOwnerId: string,
  keepAccessFor: string | null,
  actorId: string
): Promise<Dashboard> => {
  const updated = await tx.dashboard.update({
    where: { id },
    data: { ownerId: newOwnerId, updatedBy: actorId },
  });
  await tx.dashboardShare.deleteMany({
    where: { dashboardId: id, principalType: "user", principalId: newOwnerId },
  });
  if (keepAccessFor !== null && keepAccessFor !== newOwnerId) {
    await tx.dashboardShare.upsert({
      where: {
        dashboardId_principalType_principalId: {
          dashboardId: id,
          principalType: "user",
          principalId: keepAccessFor,
        },
      },
      create: {
        dashboardId: id,
        principalType: "user",
        principalId: keepAccessFor,
        createdBy: newOwnerId,
      },
      update: {},
    });
  }
  return updated;
};

/** The share that reaches the user directly, or through one of `groupIds`. */
const reaching = (
  userId: string,
  groupIds: readonly string[]
): Prisma.DashboardShareWhereInput => ({
  OR: [
    { principalType: "user", principalId: userId },
    ...(groupIds.length > 0
      ? [
          {
            principalType: "group" as const,
            principalId: { in: [...groupIds] },
          },
        ]
      : []),
  ],
});

/** Whether the dashboard is shared with the user, or with one of `groupIds`. */
export const isSharedWith = async (
  id: string,
  userId: string,
  groupIds: readonly string[],
  tx: Db = prisma
): Promise<boolean> =>
  (await tx.dashboardShare.count({
    where: { dashboardId: id, ...reaching(userId, groupIds) },
  })) > 0;

/** When each of `ids` was first shared with the user (or a group of theirs), by id; one not shared with them is not in the map. */
export const sharedAtFor = async (
  ids: readonly string[],
  userId: string,
  groupIds: readonly string[],
  tx: Db = prisma
): Promise<Map<string, Date>> => {
  const shared = new Map<string, Date>();
  if (ids.length === 0) return shared;
  const shares = await tx.dashboardShare.findMany({
    where: { dashboardId: { in: [...ids] }, ...reaching(userId, groupIds) },
    select: { dashboardId: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  for (const s of shares) {
    if (!shared.has(s.dashboardId)) shared.set(s.dashboardId, s.createdAt);
  }
  return shared;
};

/** How many shares each dashboard has, by id; one with none is 0. */
export const countShares = async (
  ids: readonly string[],
  tx: Db = prisma
): Promise<Map<string, number>> => {
  const counts = new Map(ids.map((id) => [id, 0]));
  if (ids.length === 0) return counts;
  const grouped = await tx.dashboardShare.groupBy({
    by: ["dashboardId"],
    where: { dashboardId: { in: [...ids] } },
    _count: { _all: true },
  });
  for (const g of grouped) counts.set(g.dashboardId, g._count._all);
  return counts;
};
