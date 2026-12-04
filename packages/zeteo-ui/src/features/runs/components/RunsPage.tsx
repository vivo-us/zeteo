import { OUTCOME_LABEL, OutcomeBadge } from "@/components/OutcomeBadge";
import { useAllSources } from "@/hooks/sources/useAllSources";
import { formatDuration } from "@/utils/formatDuration";
import { formatRelative } from "@/utils/formatRelative";
import { ErrorNotice } from "@/components/ErrorNotice";
import { useRuns } from "@/features/runs/api/useRuns";
import { PageHeader } from "@/components/PageHeader";
import { FilterChip } from "@/components/FilterChip";
import { useEffect, useMemo, useState } from "react";
import { useUrlFilters } from "@/lib/useUrlFilters";
import { formatCount } from "@/utils/sourceLabels";
import { formatDate } from "@/utils/formatDate";
import { useAuth } from "@tereo-io/react";
import { RunDetail } from "./RunDetail";
import { Link } from "react-router";
import "./styles.css";
import {
  PrincipalCell,
  PrincipalLabel,
  parseWho,
  useDirectory,
  whoFilter,
  whoId,
} from "@/components/principals";
import {
  Alert,
  Button,
  EmptyState,
  Spinner,
  Table,
  TableFilters,
  Badge,
  type InfiniteScrollMenuFilter,
} from "@kosmeo-ui/react";
import {
  RUN_OUTCOMES,
  type Run,
  type RunFilters,
  type RunOutcome,
} from "@/types/runs";

const ENTRY_LABEL: Record<Run["entryPoint"], string> = {
  api: "API",
  mcp: "MCP",
  export: "Export",
  dashboard: "Dashboard",
  measure_preview: "Measure preview",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only well-formed values reach the API: a hand-edited address is ignored. */
const filtersOf = (params: URLSearchParams): RunFilters => {
  const user = params.get("userId");
  const source = params.get("sourceId");
  const outcome = params.get("outcome");
  return {
    userId: user && UUID.test(user) ? user.toLowerCase() : undefined,
    sourceId: source && UUID.test(source) ? source.toLowerCase() : undefined,
    outcome: RUN_OUTCOMES.includes(outcome as RunOutcome)
      ? (outcome as RunOutcome)
      : undefined,
  };
};

export const RunsPage = () => {
  const { hasPermission } = useAuth();
  const [filters, setFilters] = useUrlFilters(
    ["userId", "sourceId", "outcome"],
    filtersOf
  );
  const canReadSources = hasPermission("zeteo.sources.read");
  // The directory needs zeteo.grants.read; a lookup by id needs only runs.
  const canListPeople = hasPermission("zeteo.grants.read");
  const anyFilter = !!(filters.userId || filters.sourceId || filters.outcome);
  const { items, isLoading, error, hasMore, loadMore } = useRuns(filters);
  const sources = useAllSources(canReadSources);
  const directory = useDirectory("admin", canListPeople);
  const [open, setOpen] = useState<Run | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setLoadingMore(false), [items.length, hasMore, error]);

  const sourceLabel = (id: string | null) => {
    if (!id) return null;
    const source = sources.sources.find((s) => s.id === id);
    return source ? source.name : null;
  };
  const sourcesRefused = sources.error?.status === 403;

  const userRef = filters.userId
    ? ({ type: "user", id: filters.userId } as const)
    : null;

  const sourceSelect = canReadSources && !sourcesRefused;
  // Runs are a user's, service accounts' included: the Who filter offers users only.
  const personSelect = !!directory.data;
  // A person from the address that the filter cannot show is a chip.
  const personChip = userRef && !personSelect ? userRef : null;
  const selectedWho = filters.userId ? whoId("user", filters.userId) : "";
  const who = useMemo(
    () =>
      directory.data
        ? [
            whoFilter(directory.data.data, {
              title: "Person",
              selected: selectedWho,
              only: ["user"],
            }),
          ]
        : [],
    [directory.data, selectedWho]
  );
  // A source from the address that the filter cannot show is a chip.
  const sourceChip =
    filters.sourceId && !sourceSelect ? filters.sourceId : null;

  // The current choices go into the definitions, so TableFilters, which
  // starts over whenever they change, starts over where it already was.
  const filterDefs: InfiniteScrollMenuFilter[] = [
    ...who,
    {
      type: "SELECT",
      title: "Outcome",
      dataKey: "outcome",
      options: RUN_OUTCOMES.map((o) => ({
        id: o,
        name: OUTCOME_LABEL[o],
        selected: o === filters.outcome,
      })),
    },
    ...(sourceSelect
      ? [
          {
            type: "SELECT" as const,
            title: "Source",
            dataKey: "sourceId",
            options: sources.sources.map((s) => ({
              id: s.id,
              name: `${s.name}${s.archivedAt ? " (archived)" : ""}`,
              selected: s.id === filters.sourceId,
            })),
          },
        ]
      : []),
  ];
  // It reports its choices as soon as it mounts, so it waits for the options
  // that hold the current choices; otherwise it would report them gone.
  const filtersReady =
    !(sourceSelect && sources.isLoading) && !directory.isLoading;

  const onFiltersChange = (params: Record<string, string>) => {
    const outcome = (params["filter[outcome]"] || undefined) as
      RunOutcome | undefined;
    const sourceId = sourceSelect
      ? params["filter[sourceId]"] || undefined
      : filters.sourceId;
    const userId = personSelect ? parseWho(params).principalId : filters.userId;
    if (
      outcome !== filters.outcome ||
      sourceId !== filters.sourceId ||
      userId !== filters.userId
    ) {
      setFilters({ userId, outcome, sourceId });
    }
  };

  return (
    <>
      <PageHeader title="Runs" divider={false} />
      <div className="z-list-toolbar z-list-toolbar-top">
        <div className="z-list-toolbar-filters z-runs-toolbar">
          {personChip && (
            <FilterChip
              clearLabel="Clear person"
              onClear={() => setFilters({ ...filters, userId: undefined })}
            >
              <PrincipalLabel refValue={personChip} />
            </FilterChip>
          )}
          {sourceChip && (
            <FilterChip
              clearLabel="Clear source"
              onClear={() => setFilters({ ...filters, sourceId: undefined })}
            >
              Source: {sourceChip}
            </FilterChip>
          )}
          {filtersReady && (
            <div className="z-runs-tablefilters">
              <TableFilters filters={filterDefs} onChange={onFiltersChange} />
            </div>
          )}
        </div>
      </div>
      {!canListPeople && (
        <Alert variant="warning">
          Filtering by person needs the Read grants permission.
        </Alert>
      )}
      {!canReadSources && (
        <Alert variant="warning">
          Filtering by source, and naming sources, needs the Read sources
          permission.
        </Alert>
      )}
      <ErrorNotice error={error} />
      <ErrorNotice
        error={sources.error?.status === 403 ? null : sources.error}
      />
      <ErrorNotice error={directory.error} />
      {isLoading ? (
        <Spinner size="lg" />
      ) : (
        <div className="z-actions-last z-runs-list">
          <Table<Run>
            rowKey={(run) => run.id}
            emptyMessage={
              error ? undefined : (
                <EmptyState>
                  {anyFilter
                    ? "No run matches these filters."
                    : "No runs recorded."}
                </EmptyState>
              )
            }
            columns={[
              {
                title: "When",
                cellElement: (run) => (
                  <time title={formatDate(run.createdAt)}>
                    {formatRelative(run.createdAt)}
                  </time>
                ),
              },
              {
                title: "Person",
                cellElement: (run) => (
                  <PrincipalCell
                    principalType="user"
                    principalId={run.userId}
                    status="active"
                  />
                ),
              },
              {
                title: "Source",
                cellElement: (run) =>
                  run.sourceId ? (
                    <Link
                      className="z-plain-link"
                      to={`/sources/${run.sourceId}`}
                    >
                      {sourceLabel(run.sourceId) ?? <code>{run.sourceId}</code>}
                    </Link>
                  ) : (
                    <span className="z-muted">—</span>
                  ),
              },
              {
                title: "Saved query",
                cellElement: (run) =>
                  run.savedQuery ? (
                    run.savedQuery.name
                  ) : (
                    <span className="z-muted">—</span>
                  ),
              },
              {
                title: "Entry point",
                cellElement: (run) => ENTRY_LABEL[run.entryPoint],
              },
              {
                title: "Outcome",
                width: "1%",
                cellElement: (run) => <OutcomeBadge outcome={run.outcome} />,
              },
              {
                title: "Duration",
                cellElement: (run) =>
                  run.outcome === "running"
                    ? "—"
                    : formatDuration(run.durationMs),
              },
              {
                title: "Rows",
                cellElement: (run) =>
                  run.rowCount === null ? (
                    <span className="z-muted">—</span>
                  ) : (
                    <span className="z-runs-rows">
                      {formatCount(run.rowCount)}
                      {run.truncated && (
                        <Badge variant="warning" size="sm">
                          Truncated
                        </Badge>
                      )}
                    </span>
                  ),
              },
              {
                title: "Error",
                cellElement: (run) =>
                  run.errorCode ? (
                    <code className="z-muted">{run.errorCode}</code>
                  ) : null,
              },
              {
                title: "",
                cellElement: (run) => (
                  <Button
                    size="sm"
                    variant="secondary"
                    fullWidth={false}
                    onClick={() => setOpen(run)}
                  >
                    Details
                  </Button>
                ),
              },
            ]}
            rows={items}
          />
        </div>
      )}
      {hasMore && (
        <div className="z-runs-more">
          <Button
            variant="secondary"
            fullWidth={false}
            isLoading={loadingMore}
            disabled={loadingMore}
            onClick={() => {
              setLoadingMore(true);
              loadMore();
            }}
          >
            Load more
          </Button>
        </div>
      )}
      {open && (
        <RunDetail
          run={open}
          sourceLabel={sourceLabel(open.sourceId)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
};
