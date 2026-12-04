import type { Panel } from "@/features/dashboards/api/types";
import type { ReactNode } from "react";

interface SectionHeaderProps {
  panel: Panel;
  /** The editor's own actions, shown in edit mode. */
  actions?: ReactNode;
}

/**
 * A section header: a title and an optional subtitle across the dashboard,
 * above the panels it heads. It runs nothing. In edit mode it is dragged by
 * its header, as a panel is.
 */
export const SectionHeader = ({ panel, actions }: SectionHeaderProps) => {
  const title = panel.title ?? "Untitled section";
  return (
    <section className="z-section" data-panel={panel.id} aria-label={title}>
      <header className="z-panel-head z-section-head">
        <div className="z-section-text">
          <h2 className="z-section-title">{title}</h2>
          {panel.subtitle && (
            <p className="z-section-subtitle">{panel.subtitle}</p>
          )}
        </div>
        {actions && <div className="z-panel-meta">{actions}</div>}
      </header>
    </section>
  );
};
