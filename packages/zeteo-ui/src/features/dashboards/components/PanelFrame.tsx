import type { PanelRun } from "@/features/dashboards/api/useRunDashboard";
import { PANEL_COPY } from "@/features/dashboards/utils/panelCopy";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons";
import { problemText } from "@/features/dashboards/utils/editing";
import { RowsLimitedPill } from "@/components/RowsLimitedPill";
import type { Panel } from "@/features/dashboards/api/types";
import { formatRelative } from "@/utils/formatRelative";
import { PanelActionsMenu } from "./PanelActionsMenu";
import { IconAction } from "@/components/IconAction";
import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { formatDate } from "@/utils/formatDate";
import { Spinner } from "@kosmeo-ui/react";
import { Chart } from "./charts/Chart";

/** HH:MM, 24-hour, in the viewer's zone. */
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

/** Narrower than this, a panel's actions fold into its "Panel actions" menu. */
const NARROW_PANEL_PX = 480;

/** Whether the element is narrower than `NARROW_PANEL_PX`, as it is resized. */
const useNarrow = (ref: RefObject<HTMLElement | null>) => {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      // A panel not laid out yet measures 0: its actions stay inline.
      if (width > 0) setNarrow(width < NARROW_PANEL_PX);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return narrow;
};

interface PanelFrameProps {
  panel: Panel;
  run?: PanelRun;
  /** Re-renders "updated n min ago" as time passes. */
  now: number;
  onRefresh?: () => void;
  /** The editor's own actions, shown in edit mode. */
  actions?: ReactNode;
}

/** One panel: its title, how fresh it is, a refresh button, and its chart or its state's message. */
export const PanelFrame = ({
  panel,
  run,
  now,
  onRefresh,
  actions,
}: PanelFrameProps) => {
  const state = run?.state ?? panel.state;
  const message =
    state === "ok"
      ? undefined
      : (run?.message ?? panel.message ?? PANEL_COPY[state]);
  const result = state === "ok" ? run?.result : undefined;
  // Only the server knows whether the dashboard's cap or the saved query's own
  // limit cut the rows, so its notice is shown as given and never made up here.
  const notice = result?.notice;
  const sectionRef = useRef<HTMLElement>(null);
  const narrow = useNarrow(sectionRef);

  return (
    <section
      ref={sectionRef}
      className="z-panel"
      data-panel={panel.id}
      aria-label={panel.title ?? "Untitled panel"}
    >
      <header className="z-panel-head">
        <h3 className="z-panel-title">{panel.title ?? "Untitled panel"}</h3>
        {run?.staleSince ? (
          <span
            className="z-panel-status z-panel-stale"
            title={[
              `Stale since ${clock(run.staleSince)}`,
              run.error?.error_description,
            ]
              .filter(Boolean)
              .join(": ")}
          >
            {narrow ? "Stale" : `Stale since ${clock(run.staleSince)}`}
          </span>
        ) : (
          // A narrow panel keeps its width for the title and the buttons.
          run?.updatedAt &&
          !narrow && (
            <time
              className="z-muted z-panel-status"
              dateTime={run.updatedAt}
              title={formatDate(run.updatedAt)}
            >
              Updated {formatRelative(run.updatedAt, now)}
            </time>
          )
        )}
        <div className="z-panel-meta">
          {state === "ok" && run?.rowsLimited && <RowsLimitedPill />}
          {run?.loading && <Spinner size="sm" />}
          {onRefresh && state === "ok" && (
            <IconAction
              icon={faRotateRight}
              label="Refresh"
              onClick={onRefresh}
            />
          )}
          {actions &&
            (narrow ? <PanelActionsMenu>{actions}</PanelActionsMenu> : actions)}
        </div>
      </header>
      <div className="z-panel-body">
        {message !== undefined ? (
          <div className="z-panel-message">
            <p>{message}</p>
            {panel.problems && panel.problems.length > 0 && (
              <ul>
                {panel.problems.map((p, i) => (
                  <li key={i}>
                    <code>{p.setting}</code>: {problemText(p.problem)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : result && panel.chart ? (
          <>
            <div className="z-panel-chart">
              <Chart chart={panel.chart} result={result} />
            </div>
            {notice && <p className="z-panel-notice">{notice}</p>}
          </>
        ) : run?.error ? (
          <p className="z-panel-message">{run.error.error_description}</p>
        ) : result ? (
          // A run newer than the dashboard as loaded: it is being reloaded.
          <p className="z-panel-message">
            This panel changed; reloading the dashboard.
          </p>
        ) : (
          <Spinner size="sm" />
        )}
      </div>
    </section>
  );
};
