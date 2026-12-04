import { fromPage, type SourceBack } from "@/features/sources/hooks/sourceBack";
import { sourceHref, sourceTypeName } from "@/utils/sourceLabels";
import { PrincipalLabel } from "@/components/principals";
import { formatRelative } from "@/utils/formatRelative";
import { ErrorNotice } from "@/components/ErrorNotice";
import { formatBytes } from "@/utils/formatBytes";
import { useState, type ReactNode } from "react";
import { formatDate } from "@/utils/formatDate";
import { SourceStatus } from "./SourceStatus";
import type { Source } from "@/types/sources";
import type { ApiError } from "@/lib/api";
import { Link } from "react-router";
import "./styles.css";
import {
  EmptyState,
  RowActions,
  Spinner,
  Switch,
  Table,
  TableCellLink,
  TableFilters,
  type InfiniteScrollMenuFilter,
} from "@kosmeo-ui/react";

const SEARCH: InfiniteScrollMenuFilter = {
  type: "SEARCH",
  title: "Search",
  dataKey: "q",
};
const KIND: InfiniteScrollMenuFilter = {
  type: "SELECT",
  title: "Kind",
  dataKey: "type",
  options: [
    { id: "postgres", name: "PostgreSQL", selected: false },
    { id: "azure-sql", name: "Azure SQL", selected: false },
    { id: "upload", name: "Upload", selected: false },
  ],
};
const ALL_FILTERS = [SEARCH, KIND];
const SEARCH_ONLY = [SEARCH];

/** Columns a list can leave out. */
export type SourceListColumn = "kind" | "owner" | "status" | "refreshed";

const Time = ({ iso }: { iso: string }) => (
  <time dateTime={iso} title={formatDate(iso)}>
    {formatRelative(iso)}
  </time>
);

interface SourcesListProps {
  sources: Source[];
  isLoading: boolean;
  error: ApiError | null;
  /** Where a source's page links back to: the page this list is on. */
  back: SourceBack;
  /** Columns left out (all are shown by default). */
  hide?: SourceListColumn[];
  /** The list's own buttons, right of the filters. */
  actions?: ReactNode;
  /** A Kind filter and a "Show archived" switch: for a list of every kind. */
  allKinds?: boolean;
  /** A row's actions, in a last column as wide as its buttons. */
  rowActions?: (source: Source) => ReactNode;
  /** Said when there is nothing to list at all. */
  emptyText: ReactNode;
}

/** A list of sources: the admin Sources page and My Zeteo's My sources. */
export const SourcesList = ({
  sources,
  isLoading,
  error,
  back,
  hide = [],
  actions,
  allKinds = false,
  rowActions,
  emptyText,
}: SourcesListProps) => {
  const [includeArchived, setIncludeArchived] = useState(false);
  const [params, setParams] = useState<Record<string, string>>({});
  const shows = (column: SourceListColumn) => !hide.includes(column);

  const q = params["filter[q]"]?.toLowerCase();
  const type = params["filter[type]"];
  const shown = sources.filter(
    (s) =>
      (includeArchived || !s.archivedAt) &&
      (!q ||
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q)) &&
      (!type || s.type === type)
  );
  const anyVisible = sources.some((s) => includeArchived || !s.archivedAt);

  return (
    <>
      <div className="z-list-toolbar">
        <div className="z-list-toolbar-filters">
          <TableFilters
            filters={allKinds ? ALL_FILTERS : SEARCH_ONLY}
            onChange={setParams}
          />
        </div>
        {actions}
        {allKinds && (
          <Switch
            size="sm"
            label="Show archived"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
          />
        )}
      </div>
      <ErrorNotice error={error} />
      {isLoading ? (
        <Spinner size="lg" />
      ) : (
        <div className={rowActions ? "z-actions-last" : undefined}>
          <Table<Source>
            rowKey={(source) => source.id}
            emptyMessage={
              error ? undefined : anyVisible ? (
                <EmptyState>No sources match these filters.</EmptyState>
              ) : (
                <EmptyState>{emptyText}</EmptyState>
              )
            }
            columns={[
              {
                title: "Name",
                cellElement: (source) => (
                  <span className="z-sources-name">
                    <TableCellLink
                      as={Link}
                      to={sourceHref(source.id)}
                      state={fromPage(back)}
                    >
                      {source.name}
                    </TableCellLink>
                    <code className="z-muted">{source.slug}</code>
                  </span>
                ),
              },
              ...(shows("kind")
                ? [
                    {
                      title: "Kind",
                      cellElement: (source: Source) =>
                        sourceTypeName(source.type),
                    },
                  ]
                : []),
              ...(shows("owner")
                ? [
                    {
                      title: "Owner",
                      cellElement: (source: Source) =>
                        source.ownerId ? (
                          <PrincipalLabel
                            refValue={{ type: "user", id: source.ownerId }}
                          />
                        ) : (
                          <span className="z-muted">—</span>
                        ),
                    },
                  ]
                : []),
              ...(shows("status")
                ? [
                    {
                      title: "Status",
                      width: "1%",
                      cellElement: (source: Source) => (
                        <SourceStatus source={source} />
                      ),
                    },
                  ]
                : []),
              {
                title: "Size",
                cellElement: (source) =>
                  source.sizeBytes === null ? (
                    <span className="z-muted">—</span>
                  ) : (
                    formatBytes(source.sizeBytes)
                  ),
              },
              {
                title: "Shared with",
                cellElement: (source) =>
                  source.shareCount > 0 ? (
                    source.shareCount.toLocaleString()
                  ) : (
                    <span className="z-muted">Not shared</span>
                  ),
              },
              ...(shows("refreshed")
                ? [
                    {
                      title: "Last refreshed",
                      cellElement: (source: Source) =>
                        source.lastRefreshedAt ? (
                          <Time iso={source.lastRefreshedAt} />
                        ) : (
                          // An upload is never refreshed: it is loaded.
                          <span className="z-muted">
                            {source.type === "upload" ? "—" : "Never"}
                          </span>
                        ),
                    },
                  ]
                : []),
              {
                title: "Added",
                cellElement: (source) => <Time iso={source.createdAt} />,
              },
              ...(rowActions
                ? [
                    {
                      title: "",
                      cellElement: (source: Source) => (
                        <RowActions align="end">
                          {rowActions(source)}
                        </RowActions>
                      ),
                    },
                  ]
                : []),
            ]}
            rows={shown}
          />
        </div>
      )}
    </>
  );
};
