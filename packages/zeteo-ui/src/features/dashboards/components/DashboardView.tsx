import { useRunDashboard } from "@/features/dashboards/api/useRunDashboard";
import { useAutoRefresh } from "@/features/dashboards/hooks/useAutoRefresh";
import type { Panel, TimeRangeKey } from "@/features/dashboards/api/types";
import { useDashboard } from "@/features/dashboards/api/useDashboard";
import { TransferDialog } from "@/components/sharing/TransferDialog";
import { freshnessOf } from "@/features/dashboards/utils/freshness";
import { Link, useNavigate, useSearchParams } from "react-router";
import { usePanels } from "@/features/dashboards/api/usePanels";
import { Badge, Button, Spinner, Tabs } from "@kosmeo-ui/react";
import { ShareDialog } from "@/components/sharing/ShareDialog";
import { PanelEditor, type EditorValue } from "./PanelEditor";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTabs } from "@/features/dashboards/api/useTabs";
import { DashboardGrid, type Place } from "./DashboardGrid";
import { MAX_TABS } from "@/features/dashboards/utils/grid";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ErrorNotice } from "@/components/ErrorNotice";
import { DashboardUpdated } from "./DashboardUpdated";
import { IconAction } from "@/components/IconAction";
import { PageHeader } from "@/components/PageHeader";
import { TimeRangePicker } from "./TimeRangePicker";
import { useUuidParam } from "@/lib/useUuidParam";
import { NotFound } from "@/components/NotFound";
import { RefreshPicker } from "./RefreshPicker";
import { disagreement } from "./disagreement";
import { useAuth } from "@tereo-io/react";
import { PanelFrame } from "./PanelFrame";
import { dashboardsHref } from "./tabs";
import type { Me } from "@/lib/auth";
import "./styles.css";
import {
  useCopyDashboard,
  useDeleteDashboard,
  useSaveDashboard,
} from "@/features/dashboards/api/useSaveDashboard";
import {
  intervalLabel,
  readRefreshChoice,
  writeRefreshChoice,
} from "@/features/dashboards/utils/refreshOptions";
import {
  TAB_PARAM,
  displayHref,
  panelsOn,
  shownTab,
} from "@/features/dashboards/utils/dashboardTabs";
import {
  faArrowLeft,
  faArrowRight,
  faArrowsRotate,
  faFloppyDisk,
  faLinkSlash,
  faPen,
  faRightLeft,
  faTrash,
} from "@fortawesome/free-solid-svg-icons";
import {
  DashboardDetailsDialog,
  MoveToTabDialog,
  NameDialog,
} from "./DashboardDialogs";

type Dialog =
  | {
      kind:
        | "share"
        | "transfer"
        | "details"
        | "copy"
        | "add"
        | "add-tab"
        | "rename-tab";
    }
  | { kind: "edit-panel" | "save-panel" | "move-panel"; panel: Panel }
  | null;

/** A dashboard's page: `/dashboards/:dashboardId`. */
export const DashboardView = () => {
  const id = useUuidParam("dashboardId");
  return id ? <DashboardPage key={id} dashboardId={id} /> : <NotFound />;
};

const DashboardPage = ({ dashboardId }: { dashboardId: string }) => {
  const {
    data: dashboard,
    error,
    isLoading,
    refetch,
  } = useDashboard(dashboardId);
  const { user, hasPermission } = useAuth<Me>();
  const [params, setParams] = useSearchParams();
  // The tab the address names, else the first; a dashboard read before tabs has none.
  const tab = dashboard && shownTab(dashboard, params.get(TAB_PARAM));
  const tabId = tab?.id;
  const tabPanels = useMemo(
    () => (dashboard ? panelsOn(dashboard.panels, tabId) : []),
    [dashboard, tabId]
  );
  // A section header runs nothing.
  const panelIds = useMemo(
    () => tabPanels.filter((p) => p.kind !== "section").map((p) => p.id),
    [tabPanels]
  );
  const runner = useRunDashboard(dashboardId, panelIds);
  const panelOps = usePanels(dashboardId);
  const tabOps = useTabs(dashboardId);
  const save = useSaveDashboard(dashboardId);
  const remove = useDeleteDashboard();
  const copy = useCopyDashboard();
  const navigate = useNavigate();
  // The viewer's own range: undefined until they choose (the dashboard's default).
  const [chosen, setChosen] = useState<TimeRangeKey | null | undefined>();
  // The viewer's own auto-refresh, remembered in this browser: undefined until
  // they choose or one was remembered (then the dashboard's own interval).
  const [refreshChoice, setRefreshChoice] = useState<number | null | undefined>(
    () => readRefreshChoice(dashboardId)
  );
  const [editing, setEditing] = useState(false);
  const [places, setPlaces] = useState<Record<string, Place>>({});
  const [dialog, setDialog] = useState<Dialog>(null);
  const [now, setNow] = useState(() => Date.now());
  const loaded = dashboard !== undefined;
  const { run } = runner;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Runs the tab shown when the dashboard is first loaded, and whenever the
  // viewer picks a range or another tab.
  useEffect(() => {
    if (loaded) void run({ timeRange: chosen, tabId });
  }, [loaded, chosen, tabId, run]);

  const refreshSeconds =
    refreshChoice === undefined
      ? (dashboard?.refreshSeconds ?? null)
      : refreshChoice;
  useAutoRefresh({
    seconds: refreshSeconds,
    enabled: loaded,
    restartKey: `${chosen}:${tabId}`,
    running: runner.running,
    pauseWhenHidden: true,
    onTick: () => {
      void refetch();
      void run({ timeRange: chosen, tabId });
    },
  });

  // A line that disagrees with the dashboard (a panel fixed or added since it
  // loaded) reloads it, once for each new disagreement, as display mode does.
  const differs = disagreement(dashboard, runner.panels);
  const reloadedFor = useRef("");
  useEffect(() => {
    if (differs === reloadedFor.current) return;
    reloadedFor.current = differs;
    if (differs !== "") void refetch();
  }, [differs, refetch]);

  if (isLoading) return <Spinner size="lg" />;
  if (!dashboard) {
    return (
      <>
        <ErrorNotice error={error} />
        <p>
          <Link to={dashboardsHref("mine")}>My dashboards</Link>
        </p>
      </>
    );
  }

  const isOwner = !!user && dashboard.owner.id === user.id;
  const canManage = isOwner || hasPermission("zeteo.dashboards.write");
  const timeRange = chosen === undefined ? dashboard.timeRange : chosen;
  const tabs = dashboard.tabs;
  const tabIndex = tabs.findIndex((t) => t.id === tabId);
  const close = () => setDialog(null);
  const selectTab = (id: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(TAB_PARAM, id);
        return next;
      },
      { replace: false }
    );
  const moveTab = (by: number) =>
    tab && tabOps.update.mutate({ tabId: tab.id, position: tabIndex + by });
  const refreshPanel = (panelId: string) =>
    void run({ panels: [panelId], timeRange: chosen });

  const saveLayout = () =>
    save.mutate(
      {
        panels: dashboard.panels.map((p) => ({
          id: p.id,
          ...(places[p.id] ?? { x: p.x, y: p.y, w: p.w, h: p.h }),
        })),
      },
      {
        onSuccess: () => {
          setEditing(false);
          setPlaces({});
        },
      }
    );

  const addPanel = async (value: EditorValue) => {
    const added = await panelOps.add.mutateAsync({
      ...(value.kind === "own"
        ? {
            kind: "own",
            savedQueryId: value.savedQueryId,
            chart: value.chart,
            timeColumn: value.timeColumn,
            title: value.title,
          }
        : value),
      ...(tabId !== undefined && { tabId }),
    });
    if (value.kind !== "section") {
      void run({ panels: [added.id], timeRange: chosen });
    }
  };

  const editPanel = async (panel: Panel, value: EditorValue) => {
    await panelOps.update.mutateAsync({
      panelId: panel.id,
      changes:
        value.kind === "own"
          ? {
              title: value.title ?? null,
              savedQueryId: value.savedQueryId,
              chart: value.chart,
              timeColumn: value.timeColumn ?? null,
            }
          : value.kind === "section"
            ? { title: value.title, subtitle: value.subtitle ?? null }
            : { title: value.title ?? null },
    });
    if (value.kind !== "section") refreshPanel(panel.id);
  };

  const panelActions = (panel: Panel) =>
    editing && isOwner ? (
      <>
        {(panel.state === "ok" || panel.kind === "own") && (
          <IconAction
            icon={faPen}
            label="Edit panel"
            onClick={() => setDialog({ kind: "edit-panel", panel })}
          />
        )}
        {panel.kind === "linked" && panel.state === "ok" && (
          <ConfirmButton
            label="Detach"
            icon={faLinkSlash}
            size="sm"
            confirmTitle="Detach panel"
            confirmText="The panel gets its own copy of the saved panel's saved query, chart and time column, and no longer changes with the saved panel."
            confirmLabel="Detach"
            onConfirm={async () => {
              await panelOps.detach.mutateAsync(panel.id);
              refreshPanel(panel.id);
            }}
          />
        )}
        {panel.kind === "own" && panel.state === "ok" && (
          <IconAction
            icon={faFloppyDisk}
            label="Save as saved panel"
            onClick={() => setDialog({ kind: "save-panel", panel })}
          />
        )}
        {tabs.length > 1 && (
          <IconAction
            icon={faRightLeft}
            label="Move to tab"
            onClick={() => setDialog({ kind: "move-panel", panel })}
          />
        )}
        <ConfirmButton
          label="Remove panel"
          icon={faTrash}
          size="sm"
          danger
          confirmTitle={
            panel.kind === "section" ? "Remove section header" : "Remove panel"
          }
          confirmText={`Remove "${panel.title ?? "Untitled panel"}" from this dashboard?`}
          confirmLabel="Remove"
          onConfirm={() => panelOps.remove.mutateAsync(panel.id)}
        />
      </>
    ) : undefined;

  const actions = (
    <div className="z-header-actions">
      {editing ? (
        <>
          <Button
            size="sm"
            fullWidth={false}
            onClick={() => setDialog({ kind: "add" })}
          >
            Add panel
          </Button>
          <Button
            size="sm"
            fullWidth={false}
            isLoading={save.isPending}
            onClick={saveLayout}
          >
            Save layout
          </Button>
          <Button
            size="sm"
            variant="secondary"
            fullWidth={false}
            onClick={() => {
              setEditing(false);
              setPlaces({});
            }}
          >
            Cancel
          </Button>
        </>
      ) : (
        <>
          <Button
            size="sm"
            variant="secondary"
            fullWidth={false}
            onClick={() =>
              navigate(
                displayHref(dashboard.id, tabs.length > 1 ? tabId : undefined)
              )
            }
          >
            Display
          </Button>
          {isOwner && (
            <>
              <Button
                size="sm"
                variant="secondary"
                fullWidth={false}
                onClick={() => setEditing(true)}
              >
                Edit layout
              </Button>
              <Button
                size="sm"
                variant="secondary"
                fullWidth={false}
                onClick={() => setDialog({ kind: "details" })}
              >
                Edit details
              </Button>
            </>
          )}
          {!isOwner && (
            <Button
              size="sm"
              variant="secondary"
              fullWidth={false}
              onClick={() => setDialog({ kind: "copy" })}
            >
              Copy to mine
            </Button>
          )}
          {canManage && (
            <>
              <Button
                size="sm"
                variant="secondary"
                fullWidth={false}
                onClick={() => setDialog({ kind: "share" })}
              >
                Share
              </Button>
              <Button
                size="sm"
                variant="secondary"
                fullWidth={false}
                onClick={() => setDialog({ kind: "transfer" })}
              >
                Transfer
              </Button>
              <ConfirmButton
                label="Delete"
                size="sm"
                danger
                confirmTitle="Delete dashboard"
                confirmText={`Delete "${dashboard.name}"? Its tabs and panels go with it, it stops being shared, and it cannot be recovered.`}
                confirmLabel="Delete"
                onConfirm={async () => {
                  await remove.mutateAsync(dashboard.id);
                  navigate(dashboardsHref("mine"));
                }}
              />
            </>
          )}
        </>
      )}
    </div>
  );

  const backTab = isOwner || !dashboard.sharedAt ? "mine" : "shared";
  const freshness = freshnessOf(runner.panels, panelIds);

  return (
    <>
      <Link className="z-muted-link z-back-link" to={dashboardsHref(backTab)}>
        ← {backTab === "mine" ? "My dashboards" : "Shared with me"}
      </Link>
      <div className="z-source-header">
        <PageHeader
          title={dashboard.name}
          badges={
            <Badge size="sm" variant="secondary">
              {isOwner ? "Yours" : `From ${dashboard.owner.name ?? "someone"}`}
            </Badge>
          }
          actions={actions}
          divider={false}
        />
      </div>
      {dashboard.description && (
        <p className="z-table-description">{dashboard.description}</p>
      )}
      {tab && (tabs.length > 1 || (editing && isOwner)) && (
        <div className="z-dashboard-tabs">
          <Tabs
            stripOnly
            tabs={tabs.map((t) => ({ key: t.id, label: t.name }))}
            active={tab.id}
            onChange={selectTab}
          />
          {editing && isOwner && (
            <div className="z-tab-actions">
              <Button
                size="sm"
                variant="secondary"
                fullWidth={false}
                disabled={tabs.length >= MAX_TABS}
                title={
                  tabs.length >= MAX_TABS
                    ? `A dashboard has at most ${MAX_TABS} tabs`
                    : undefined
                }
                onClick={() => setDialog({ kind: "add-tab" })}
              >
                Add tab
              </Button>
              <IconAction
                icon={faPen}
                label={`Rename tab "${tab.name}"`}
                onClick={() => setDialog({ kind: "rename-tab" })}
              />
              {tabIndex > 0 && (
                <IconAction
                  icon={faArrowLeft}
                  label={`Move tab "${tab.name}" left`}
                  onClick={() => moveTab(-1)}
                />
              )}
              {tabIndex < tabs.length - 1 && (
                <IconAction
                  icon={faArrowRight}
                  label={`Move tab "${tab.name}" right`}
                  onClick={() => moveTab(1)}
                />
              )}
              {tabs.length > 1 && (
                <ConfirmButton
                  label={`Delete tab "${tab.name}"`}
                  icon={faTrash}
                  size="sm"
                  danger
                  confirmTitle="Delete tab"
                  confirmText={
                    tabPanels.length === 0
                      ? `Delete the tab "${tab.name}"?`
                      : `Delete the tab "${tab.name}" and its ${tabPanels.length === 1 ? "panel" : `${tabPanels.length} panels`}? They cannot be recovered; move a panel to another tab first to keep it.`
                  }
                  confirmLabel="Delete tab"
                  onConfirm={async () => {
                    await tabOps.remove.mutateAsync(tab.id);
                    setPlaces((prev) =>
                      Object.fromEntries(
                        Object.entries(prev).filter(
                          ([id]) => !tabPanels.some((p) => p.id === id)
                        )
                      )
                    );
                    selectTab(tabs[tabIndex === 0 ? 1 : tabIndex - 1]!.id);
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}
      <ErrorNotice error={tabOps.update.error} />
      <div className="z-dashboard-toolbar">
        <div className="z-dashboard-range">
          <TimeRangePicker value={timeRange} onChange={setChosen} />
        </div>
        <div className="z-dashboard-refresh">
          <RefreshPicker
            value={refreshSeconds}
            onChange={(v) => {
              setRefreshChoice(v);
              writeRefreshChoice(dashboardId, v);
            }}
          />
        </div>
        {refreshSeconds !== null ? (
          <span className="z-dashboard-live">
            <Badge size="sm" variant="success">
              Live · every {intervalLabel(refreshSeconds)}
            </Badge>
          </span>
        ) : (
          // Manual refresh only while auto-refresh is off.
          <span className="z-dashboard-refresh-all">
            <IconAction
              icon={faArrowsRotate}
              label="Refresh all"
              onClick={() => void run({ timeRange: chosen, tabId })}
            />
          </span>
        )}
        <span className="z-dashboard-updated-box">
          <DashboardUpdated updatedAt={freshness.updatedAt} now={now} />
        </span>
      </div>
      <ErrorNotice error={save.error} />
      {runner.error && runner.error.code !== "cancelled" && (
        <ErrorNotice error={runner.error} />
      )}
      {tabPanels.length === 0 ? (
        <p className="z-note">
          {isOwner
            ? editing
              ? "No panels on this tab yet. Choose Add panel."
              : "No panels yet. Choose Edit layout, then Add panel."
            : tabs.length > 1
              ? "This tab has no panels yet."
              : "This dashboard has no panels yet."}
        </p>
      ) : (
        <DashboardGrid
          key={tabId}
          panels={tabPanels}
          places={places}
          editing={editing}
          onPlacesChange={setPlaces}
          renderPanel={(panel) => (
            <PanelFrame
              panel={panel}
              run={runner.panels[panel.id]}
              outOfStep={freshness.outOfStep.has(panel.id)}
              onRefresh={
                refreshSeconds === null
                  ? () => refreshPanel(panel.id)
                  : undefined
              }
              actions={panelActions(panel)}
            />
          )}
        />
      )}

      {dialog?.kind === "share" && (
        <ShareDialog objectType="dashboard" id={dashboard.id} onClose={close} />
      )}
      {dialog?.kind === "transfer" && (
        <TransferDialog
          objectType="dashboard"
          id={dashboard.id}
          onClose={close}
        />
      )}
      {dialog?.kind === "details" && (
        <DashboardDetailsDialog dashboard={dashboard} onClose={close} />
      )}
      {dialog?.kind === "copy" && (
        <NameDialog
          title="Copy to my dashboards"
          submitLabel="Copy"
          noun="dashboard"
          initialName={`${dashboard.name} (copy)`}
          onSubmit={async ({ name }) => {
            const made = await copy.mutateAsync({ id: dashboard.id, name });
            navigate(`/dashboards/${made.id}`);
          }}
          onClose={close}
        />
      )}
      {dialog?.kind === "add" && (
        <PanelEditor
          heading="Add panel"
          submitLabel="Add panel"
          purpose="dashboard"
          allowLinked
          allowSection
          onSubmit={addPanel}
          onClose={close}
        />
      )}
      {dialog?.kind === "edit-panel" && (
        <PanelEditor
          heading={
            dialog.panel.kind === "section"
              ? "Edit section header"
              : "Edit panel"
          }
          submitLabel={
            dialog.panel.kind === "section"
              ? "Save section header"
              : "Save panel"
          }
          purpose="dashboard"
          initial={{
            kind: dialog.panel.kind,
            savedQueryId: dialog.panel.savedQueryId,
            savedPanelId: dialog.panel.savedPanelId,
            chart: dialog.panel.chart,
            timeColumn: dialog.panel.timeColumn,
            title: dialog.panel.title ?? undefined,
            subtitle: dialog.panel.subtitle,
          }}
          onSubmit={(value) => editPanel(dialog.panel, value)}
          onClose={close}
        />
      )}
      {dialog?.kind === "add-tab" && (
        <NameDialog
          title="Add tab"
          submitLabel="Add tab"
          noun="tab"
          maxLength={60}
          taken="This dashboard already has a tab with this name."
          onSubmit={async ({ name }) => {
            const made = await tabOps.add.mutateAsync({ name });
            selectTab(made.id);
          }}
          onClose={close}
        />
      )}
      {dialog?.kind === "rename-tab" && tab && (
        <NameDialog
          title="Rename tab"
          submitLabel="Rename"
          noun="tab"
          maxLength={60}
          taken="This dashboard already has a tab with this name."
          initialName={tab.name}
          onSubmit={({ name }) =>
            tabOps.update.mutateAsync({ tabId: tab.id, name })
          }
          onClose={close}
        />
      )}
      {dialog?.kind === "move-panel" && (
        <MoveToTabDialog
          panelTitle={dialog.panel.title ?? "Untitled panel"}
          tabs={tabs.filter((t) => t.id !== dialog.panel.tabId)}
          onSubmit={async (to) => {
            await panelOps.update.mutateAsync({
              panelId: dialog.panel.id,
              changes: { tabId: to },
            });
            // Its unsaved place was on this tab's grid.
            setPlaces((prev) => {
              const { [dialog.panel.id]: _moved, ...rest } = prev;
              return rest;
            });
          }}
          onClose={close}
        />
      )}
      {dialog?.kind === "save-panel" && (
        <NameDialog
          title="Save as saved panel"
          submitLabel="Save saved panel"
          noun="saved panel"
          initialName={dialog.panel.title ?? ""}
          withDescription
          onSubmit={({ name, description }) =>
            panelOps.saveAs.mutateAsync({
              panelId: dialog.panel.id,
              name,
              ...(description && { description }),
            })
          }
          onClose={close}
        />
      )}
    </>
  );
};
