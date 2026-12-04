import { formatRelative } from "@/utils/formatRelative";
import { formatDate } from "@/utils/formatDate";

interface DashboardUpdatedProps {
  /** The dashboard's time (`freshnessOf`); nothing is shown before any result. */
  updatedAt?: string;
  /** Re-renders "Updated n min ago" as time passes. */
  now: number;
}

/** The one "Updated" time of a dashboard, for every panel in step with it. */
export const DashboardUpdated = ({ updatedAt, now }: DashboardUpdatedProps) =>
  updatedAt ? (
    <time
      className="z-muted z-dashboard-updated"
      dateTime={updatedAt}
      title={formatDate(updatedAt)}
    >
      Updated {formatRelative(updatedAt, now)}
    </time>
  ) : null;
