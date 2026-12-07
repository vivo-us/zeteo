import { useRunDashboard } from "@/features/dashboards/api/useRunDashboard";
import { useAutoRefresh } from "@/features/dashboards/hooks/useAutoRefresh";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DashboardTheme } from "@/features/dashboards/api/types";
import { useDashboard } from "@/features/dashboards/api/useDashboard";
import { faExpand, faXmark } from "@fortawesome/free-solid-svg-icons";
import { freshnessOf } from "@/features/dashboards/utils/freshness";
import { Alert, Button, Centered, Spinner } from "@kosmeo-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useNavigate, useSearchParams } from "react-router";
import { ErrorNotice } from "@/components/ErrorNotice";
import { DashboardUpdated } from "./DashboardUpdated";
import { useUuidParam } from "@/lib/useUuidParam";
import { NotFound } from "@/components/NotFound";
import { DashboardGrid } from "./DashboardGrid";
import { disagreement } from "./disagreement";
import { useAuth } from "@tereo-io/react";
import { PanelFrame } from "./PanelFrame";
import "./styles.css";
import {
  TAB_PARAM,
  dashboardHref,
  panelsOn,
  shownTab,
} from "@/features/dashboards/utils/dashboardTabs";

const DARK = "(prefers-color-scheme: dark)";

/**
 * Puts the dashboard's theme on the page through `data-theme`, which the
 * charts watch; `auto` follows the system preference. Restores what was there.
 */
const useDisplayTheme = (theme: DashboardTheme | undefined) => {
  useEffect(() => {
    if (!theme) return;
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    const media = window.matchMedia?.(DARK);
    const apply = () =>
      root.setAttribute(
        "data-theme",
        theme === "auto" ? (media?.matches ? "dark" : "light") : theme
      );
    apply();
    if (theme === "auto") media?.addEventListener?.("change", apply);
    return () => {
      media?.removeEventListener?.("change", apply);
      if (before === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", before);
    };
  }, [theme]);
};

const HIDE_AFTER_MS = 3000;

/**
 * The display's controls in the top-right corner: "Exit display", back to the
 * dashboard, and "Full screen". Shown on load and while the mouse moves,
 * hidden after 3 seconds without movement (an unattended screen stays clean).
 * "Full screen" is not shown while the document is full screen, nor where the
 * browser has no Fullscreen API; a refused request is ignored.
 */
export const DisplayControls = ({
  dashboardId,
  tabId,
}: {
  dashboardId: string;
  /** The tab shown, which the dashboard's page opens at. */
  tabId?: string;
}) => {
  const navigate = useNavigate();
  const [visible, setVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(
    () => document.fullscreenElement != null
  );

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      setVisible(true);
      clearTimeout(timer);
      timer = setTimeout(() => setVisible(false), HIDE_AFTER_MS);
    };
    const onChange = () => setFullscreen(document.fullscreenElement != null);
    show();
    document.addEventListener("mousemove", show);
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousemove", show);
      document.removeEventListener("fullscreenchange", onChange);
    };
  }, []);

  return (
    <div className="z-display-controls" data-visible={visible}>
      {document.fullscreenEnabled && !fullscreen && (
        <Button
          size="sm"
          variant="secondary"
          fullWidth={false}
          onClick={() => {
            // A refusal (browser policy, an iframe without allowfullscreen) leaves the page as it is.
            void Promise.resolve(
              document.documentElement.requestFullscreen()
            ).catch(() => undefined);
          }}
        >
          <FontAwesomeIcon icon={faExpand} /> Full screen
        </Button>
      )}
      <Button
        size="sm"
        variant="secondary"
        fullWidth={false}
        title="Exit display (Esc)"
        onClick={() => {
          // Leaving the page leaves full screen too.
          if (document.fullscreenElement)
            void Promise.resolve(document.exitFullscreen?.()).catch(
              () => undefined
            );
          navigate(dashboardHref(dashboardId, tabId));
        }}
      >
        <FontAwesomeIcon icon={faXmark} /> Exit display
      </Button>
    </div>
  );
};

/**
 * Esc leaves display mode for the dashboard's page. In full screen the
 * browser takes Esc to leave full screen first; a second Esc leaves the
 * display.
 */
const useEscapeToExit = (dashboardId: string, tabId?: string) => {
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.fullscreenElement) return;
      navigate(dashboardHref(dashboardId, tabId));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [dashboardId, tabId, navigate]);
};

/** A wall screen must not bounce into a sign-in loop: it says so and waits to be signed in again. */
export const DisplaySignedOut = () => {
  const { signIn } = useAuth();
  return (
    <Centered>
      <div className="z-display-signedout">
        <Alert variant="warning">
          <p>Signed out — sign in again on this screen</p>
        </Alert>
        <Button
          fullWidth={false}
          onClick={() => void signIn({ returnTo: window.location.pathname })}
        >
          Sign in
        </Button>
      </div>
    </Centered>
  );
};

/**
 * `/dashboards/:dashboardId/display`: the dashboard alone, refreshing itself;
 * one tab of it, `?tab=<id>`, else the first.
 */
export const DisplayPage = () => {
  const id = useUuidParam("dashboardId");
  return id ? <Display key={id} dashboardId={id} /> : <NotFound />;
};

const Display = ({ dashboardId }: { dashboardId: string }) => {
  const {
    data: dashboard,
    error,
    failureReason,
    isLoading,
    refetch,
  } = useDashboard(dashboardId, { retryUntilLoaded: true });
  const [params] = useSearchParams();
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
  const [now, setNow] = useState(() => Date.now());
  const { run } = runner;
  const loaded = dashboard !== undefined;
  const refreshSeconds = dashboard?.refreshSeconds ?? null;
  useDisplayTheme(dashboard?.theme);
  useEscapeToExit(dashboardId, tabId);

  // Once a 401 is seen the screen stays signed out until the person signs in.
  const [signedOut, setSignedOut] = useState(false);
  const unauthorized = error?.status === 401 || runner.error?.status === 401;
  useEffect(() => {
    if (unauthorized) setSignedOut(true);
  }, [unauthorized]);

  // A tick never cuts a run still going: a slow run finishes first. Held in
  // a ref from the moment the run starts, not from its next render.
  const running = useRef<Promise<void> | null>(null);
  const runUnlessRunning = useCallback(() => {
    if (running.current) return;
    running.current = run({ tabId }).finally(() => {
      running.current = null;
    });
  }, [run, tabId]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // The dashboard's own range: a display has no picker.
  useEffect(() => {
    if (loaded) runUnlessRunning();
  }, [loaded, runUnlessRunning]);

  // Each tick reloads the dashboard too, so the owner's changes appear.
  useAutoRefresh({
    seconds: refreshSeconds,
    enabled: loaded && !signedOut,
    onTick: () => {
      if (running.current) return;
      void refetch();
      runUnlessRunning();
    },
  });

  // A line that disagrees with the dashboard (a panel fixed or added since it
  // loaded) reloads it, once for each new disagreement.
  const differs = disagreement(dashboard, runner.panels);
  const reloadedFor = useRef("");
  useEffect(() => {
    if (differs === reloadedFor.current) return;
    reloadedFor.current = differs;
    if (differs !== "" && !signedOut) void refetch();
  }, [differs, signedOut, refetch]);

  if (signedOut || unauthorized) {
    return <DisplaySignedOut />;
  }
  if (!dashboard) {
    // While a failed load is retried its reason stays up; the screen recovers on its own.
    const shown = error ?? failureReason;
    if (isLoading && !shown) {
      return (
        <Centered>
          <Spinner size="lg" />
        </Centered>
      );
    }
    return (
      <div className="z-display">
        <ErrorNotice error={shown} />
      </div>
    );
  }

  const freshness = freshnessOf(runner.panels, panelIds);

  return (
    <div className="z-display">
      <DisplayControls
        dashboardId={dashboardId}
        tabId={dashboard.tabs.length > 1 ? tabId : undefined}
      />
      <div className="z-display-head">
        <h1 className="z-display-title">{dashboard.name}</h1>
        {tab && dashboard.tabs.length > 1 && (
          <span className="z-display-tab">{tab.name}</span>
        )}
        <DashboardUpdated updatedAt={freshness.updatedAt} now={now} />
      </div>
      {tabPanels.length === 0 ? (
        <p className="z-note">
          {dashboard.tabs.length > 1
            ? "This tab has no panels yet."
            : "This dashboard has no panels yet."}
        </p>
      ) : (
        <DashboardGrid
          panels={tabPanels}
          editing={false}
          renderPanel={(panel) => (
            <PanelFrame
              panel={panel}
              run={runner.panels[panel.id]}
              outOfStep={freshness.outOfStep.has(panel.id)}
            />
          )}
        />
      )}
    </div>
  );
};
