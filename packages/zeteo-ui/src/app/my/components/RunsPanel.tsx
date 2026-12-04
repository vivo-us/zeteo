import { isUnrecordable, isWithheld, type MyRun } from "@/app/my/api/types";
import { SaveQueryDialog } from "@/features/saved-queries";
import { OutcomeBadge } from "@/components/OutcomeBadge";
import { formatDuration } from "@/utils/formatDuration";
import { formatRelative } from "@/utils/formatRelative";
import { ErrorNotice } from "@/components/ErrorNotice";
import { IconAction } from "@/components/IconAction";
import { formatCount } from "@/utils/sourceLabels";
import { Button, Spinner } from "@kosmeo-ui/react";
import { useMyRuns } from "@/app/my/api/useMyRuns";
import { formatDate } from "@/utils/formatDate";
import { useOpenSaved } from "./useOpenSaved";
import { useState } from "react";
import {
  faBookmark,
  faEye,
  faEyeSlash,
} from "@fortawesome/free-solid-svg-icons";

/** How many runs show at first, and how many more each "Show more" adds. */
export const RUNS_STEP = 10;

const ENTRY_LABEL: Record<MyRun["entryPoint"], string> = {
  api: "API",
  mcp: "MCP",
  export: "Export",
  dashboard: "Dashboard",
  measure_preview: "Measure preview",
};

/** A string field of the run's query JSON, when it has one. */
const fieldOf = (query: unknown, key: "source" | "from"): string | null => {
  if (typeof query !== "object" || query === null) return null;
  const value = (query as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
};

const RunRow = ({
  run,
  onSave,
}: {
  run: MyRun;
  onSave: (query: unknown) => void;
}) => {
  const [open, setOpen] = useState(false);
  const withheld = isWithheld(run.query);
  const hasQuery =
    !withheld &&
    !isUnrecordable(run.query) &&
    typeof run.query === "object" &&
    run.query !== null;
  const source = fieldOf(run.query, "source");
  const from = fieldOf(run.query, "from");
  // A saved query's name, else the table it read, as source.table.
  const what =
    run.savedQuery?.name ??
    (source && from ? `${source}.${from}` : (source ?? from));
  return (
    <li className="z-run-row">
      <div className="z-run-line">
        <div className="z-run-main">
          <span className="z-run-what" title={what ?? undefined}>
            {what ?? <span className="z-muted">Query withheld</span>}
          </span>
          <span className="z-run-meta">
            <time dateTime={run.createdAt} title={formatDate(run.createdAt)}>
              {formatRelative(run.createdAt)}
            </time>
            {" · "}
            {ENTRY_LABEL[run.entryPoint]}
            {run.rowCount !== null && <> · {formatCount(run.rowCount)} rows</>}
            {run.truncated && <> · truncated</>}
            {" · "}
            {formatDuration(run.durationMs)}
            {run.errorCode && (
              <>
                {" · "}
                <code>{run.errorCode}</code>
              </>
            )}
            {withheld && run.savedQuery && <> · Query withheld</>}
          </span>
        </div>
        <OutcomeBadge outcome={run.outcome} />
        <span className="z-run-actions">
          {hasQuery && (
            <>
              <IconAction
                icon={open ? faEyeSlash : faEye}
                label={open ? "Hide query" : "Show query"}
                expanded={open}
                onClick={() => setOpen(!open)}
              />
              <IconAction
                icon={faBookmark}
                label="Save as saved query"
                onClick={() => onSave(run.query)}
              />
            </>
          )}
        </span>
      </div>
      {open && hasQuery && (
        <pre className="z-my-json">{JSON.stringify(run.query, null, 2)}</pre>
      )}
    </li>
  );
};

interface RunsListProps {
  /** Only that many, and no paging. */
  limit?: number;
  /** Only the caller's runs of this saved query. */
  savedQueryId?: string;
  empty?: string;
}

/** The caller's runs, newest first, paged with "Show more". */
export const RunsList = ({
  limit,
  savedQueryId,
  empty = "You have not run anything yet.",
}: RunsListProps) => {
  const { items, isLoading, error, hasMore, loadMore } =
    useMyRuns(savedQueryId);
  const [shown, setShown] = useState(limit ?? RUNS_STEP);
  const [saving, setSaving] = useState<{ query: unknown } | null>(null);
  const openSaved = useOpenSaved();
  const visible = items.slice(0, shown);
  const more = limit === undefined && (items.length > shown || hasMore);

  const showMore = () => {
    const next = shown + RUNS_STEP;
    setShown(next);
    if (next > items.length && hasMore) loadMore();
  };

  return (
    <>
      {isLoading && <Spinner size="sm" />}
      <ErrorNotice error={error} />
      {!isLoading && !error && items.length === 0 && (
        <p className="z-note">{empty}</p>
      )}
      {visible.length > 0 && (
        <ul className="z-run-list" aria-label="Recent runs">
          {visible.map((run) => (
            <RunRow
              key={run.id}
              run={run}
              onSave={(query) => setSaving({ query })}
            />
          ))}
        </ul>
      )}
      {more && (
        <div className="z-my-more">
          <Button
            size="sm"
            variant="secondary"
            fullWidth={false}
            onClick={showMore}
          >
            Show more
          </Button>
        </div>
      )}
      {saving && (
        <SaveQueryDialog
          query={saving.query}
          onClose={() => setSaving(null)}
          onSaved={openSaved}
        />
      )}
    </>
  );
};
