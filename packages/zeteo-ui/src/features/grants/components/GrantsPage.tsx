import { faTrash, faUserCheck } from "@fortawesome/free-solid-svg-icons";
import { tableLabel, useAllTables } from "@/hooks/tables/useAllTables";
import type { Grant, GrantFilters } from "@/features/grants/api/types";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { EffectiveAccessDialog } from "./EffectiveAccessDialog";
import { useAllSources } from "@/hooks/sources/useAllSources";
import { useGrants } from "@/features/grants/api/useGrants";
import { GrantDeleteButton } from "./GrantDeleteButton";
import { ErrorNotice } from "@/components/ErrorNotice";
import { FilterChip } from "@/components/FilterChip";
import { PageHeader } from "@/components/PageHeader";
import { EditButton } from "@/components/EditButton";
import { useEffect, useMemo, useState } from "react";
import { useUrlFilters } from "@/lib/useUrlFilters";
import { GrantDialog } from "./GrantDialog";
import { useAuth } from "@tereo-io/react";
import { Link } from "react-router";
import "./styles.css";
import {
  PrincipalCell,
  PrincipalLabel,
  parseWho,
  useDirectory,
  whoFilter,
  whoId,
  type PrincipalRef,
} from "@/components/principals";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  RowActions,
  Spinner,
  Table,
  TableFilters,
  type InfiniteScrollMenuFilter,
} from "@kosmeo-ui/react";

const columnsText = (grant: Grant) =>
  grant.allColumns
    ? "All columns"
    : `${grant.columns.length} ${grant.columns.length === 1 ? "column" : "columns"}`;

/** What a grant does to the table's rows: a pill when it limits or lifts them. */
const rowsCell = (grant: Grant) => {
  const problems = grant.rowRuleProblems ?? [];
  const warn = problems.length > 0 && (
    <>
      {" "}
      <span title={problems.join(" ")}>
        <Badge variant="warning" size="sm">
          Needs attention
        </Badge>
      </span>
    </>
  );
  if (grant.rowAccess === "all") {
    return (
      <Badge variant="secondary" size="sm">
        All rows
      </Badge>
    );
  }
  if (grant.rowAccess === "rule") {
    return (
      <>
        <span title={grant.rowRuleDescription ?? undefined}>
          <Badge variant="secondary" size="sm">
            Row rule
          </Badge>
        </span>
        {warn}
      </>
    );
  }
  return <span className="z-muted">—</span>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidParam = (params: URLSearchParams, key: string) => {
  const value = params.get(key);
  return value && UUID.test(value) ? value.toLowerCase() : undefined;
};

/** The filters the address asks for, minus anything invalid or half a principal. */
const filtersOf = (params: URLSearchParams): GrantFilters => {
  const type = params.get("principalType");
  const principalId = uuidParam(params, "principalId");
  const principalType = type === "user" || type === "group" ? type : undefined;
  const pair = principalType && principalId;
  return {
    sourceId: uuidParam(params, "sourceId"),
    tableId: uuidParam(params, "tableId"),
    principalType: pair ? principalType : undefined,
    principalId: pair ? principalId : undefined,
  };
};

export const GrantsPage = () => {
  const { hasPermission } = useAuth();
  const [filters, setFilters] = useUrlFilters(
    ["sourceId", "tableId", "principalType", "principalId"],
    filtersOf
  );
  const canReadSources = hasPermission("zeteo.sources.read");
  const { items, isLoading, error, hasMore, loadMore } = useGrants(filters);
  const sources = useAllSources(canReadSources);
  const tables = useAllTables(canReadSources ? filters.sourceId : undefined);
  // Who: everyone in the directory, so anyone can be chosen, granted or not.
  const directory = useDirectory("admin");

  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setLoadingMore(false), [items.length, hasMore, error]);

  const principal: PrincipalRef | null =
    filters.principalType && filters.principalId
      ? { type: filters.principalType, id: filters.principalId }
      : null;
  const anyFilter = !!(filters.sourceId || filters.tableId || principal);
  const selectsUnavailable = !canReadSources || sources.error?.status === 403;
  const canWrite = hasPermission("zeteo.grants.write");
  const [dialog, setDialog] = useState<{ grant?: Grant } | null>(null);
  const [effective, setEffective] = useState<Grant | null>(null);

  // A filter the selects cannot show (no Read sources, or a table from the
  // address without its source) is a chip, named from what is known.
  const sourceChip =
    filters.sourceId && selectsUnavailable
      ? (items.find((g) => g.source.id === filters.sourceId)?.source.slug ??
        filters.sourceId)
      : null;
  const tableChip =
    filters.tableId && (selectsUnavailable || !filters.sourceId)
      ? (() => {
          const known = items.find((g) => g.table.id === filters.tableId);
          return known ? tableLabel(known.table) : filters.tableId;
        })()
      : null;

  // Without the directory, a principal from the address is a chip.
  const whoAvailable = !!directory.data;
  const principalChip = principal && directory.isError ? principal : null;
  const selectedWho = principal ? whoId(principal.type, principal.id) : "";
  const who = useMemo(
    () =>
      directory.data
        ? [whoFilter(directory.data.data, { selected: selectedWho })]
        : [],
    [directory.data, selectedWho]
  );

  // The current choices go into the definitions, so TableFilters, which
  // starts over whenever they change, starts over where it already was.
  const filterDefs: InfiniteScrollMenuFilter[] = [
    ...who,
    ...(selectsUnavailable
      ? []
      : [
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
        ]),
    ...(filters.sourceId && !selectsUnavailable
      ? [
          {
            type: "SELECT" as const,
            title: "Table",
            dataKey: "tableId",
            options: tables.tables.map((t) => ({
              id: t.id,
              name: `${tableLabel(t)}${t.missingSince ? " (missing)" : ""}`,
              selected: t.id === filters.tableId,
            })),
          },
        ]
      : []),
  ];

  // TableFilters reports its choices as soon as it mounts, so it waits for the
  // options that hold the current choices; otherwise it would report them gone.
  const filtersReady =
    !directory.isLoading &&
    (selectsUnavailable ||
      (!sources.isLoading && !(filters.sourceId && tables.isLoading)));

  const onFiltersChange = (params: Record<string, string>) => {
    // Filters the bar does not show keep what the address says.
    const sourceId = selectsUnavailable
      ? filters.sourceId
      : params["filter[sourceId]"] || undefined;
    // A table belongs to one source: changing the source drops it. Without
    // a source there is no Table filter, so a table from the address stays.
    const tableId =
      sourceId !== filters.sourceId
        ? undefined
        : filters.sourceId && !selectsUnavailable
          ? params["filter[tableId]"] || undefined
          : filters.tableId;
    const chosen = whoAvailable
      ? parseWho(params)
      : {
          principalType: filters.principalType,
          principalId: filters.principalId,
        };
    if (
      sourceId !== filters.sourceId ||
      tableId !== filters.tableId ||
      chosen.principalId !== filters.principalId ||
      chosen.principalType !== filters.principalType
    ) {
      setFilters({
        sourceId,
        tableId,
        principalType: chosen.principalType,
        principalId: chosen.principalId,
      });
    }
  };

  return (
    <>
      <PageHeader title="Grants" divider={false} />
      <div className="z-list-toolbar z-list-toolbar-top">
        <div className="z-list-toolbar-filters z-grants-toolbar">
          {sourceChip && (
            <FilterChip
              clearLabel="Clear source"
              onClear={() =>
                setFilters({
                  ...filters,
                  sourceId: undefined,
                  tableId: undefined,
                })
              }
            >
              Source: {sourceChip}
            </FilterChip>
          )}
          {tableChip && (
            <FilterChip
              clearLabel="Clear table"
              onClear={() => setFilters({ ...filters, tableId: undefined })}
            >
              Table: {tableChip}
            </FilterChip>
          )}
          {principalChip && (
            <FilterChip
              clearLabel="Clear person or group"
              onClear={() =>
                setFilters({
                  ...filters,
                  principalType: undefined,
                  principalId: undefined,
                })
              }
            >
              <PrincipalLabel refValue={principalChip} />
            </FilterChip>
          )}
          {filtersReady && (
            <div className="z-grants-tablefilters">
              <TableFilters filters={filterDefs} onChange={onFiltersChange} />
            </div>
          )}
        </div>
        {canWrite && (
          <Button size="sm" fullWidth={false} onClick={() => setDialog({})}>
            New grant
          </Button>
        )}
      </div>
      {selectsUnavailable && (
        <Alert variant="warning">
          Filtering by source or table needs the Read sources permission.
        </Alert>
      )}
      <ErrorNotice
        error={sources.error?.status === 403 ? null : sources.error}
      />
      <ErrorNotice error={directory.error} />
      <ErrorNotice error={error} />
      {isLoading ? (
        <Spinner size="lg" />
      ) : (
        <div className="z-actions-last">
          <Table<Grant>
            rowKey={(grant) => grant.id}
            emptyMessage={
              error ? undefined : (
                <EmptyState>
                  {anyFilter
                    ? "No grant matches these filters."
                    : "No grants yet."}
                </EmptyState>
              )
            }
            columns={[
              {
                title: "Principal",
                cellElement: (grant) => (
                  <PrincipalCell
                    principalType={grant.principalType}
                    principalId={grant.principalId}
                    status={grant.principalStatus}
                  />
                ),
              },
              {
                title: "Source",
                cellElement: (grant) => (
                  <Link
                    className="z-plain-link"
                    to={`/sources/${grant.source.id}`}
                  >
                    {sources.sources.find((x) => x.id === grant.source.id)
                      ?.name ?? grant.source.slug}
                  </Link>
                ),
              },
              {
                title: "Table",
                cellElement: (grant) => (
                  <>
                    <Link
                      className="z-plain-link z-grant-table"
                      to={`/sources/${grant.source.id}/tables/${grant.table.id}`}
                    >
                      <span className="z-muted">{grant.table.schemaName}.</span>
                      <wbr />
                      {grant.table.name}
                    </Link>
                    {grant.table.missing && (
                      <>
                        {" "}
                        <Badge variant="warning" size="sm">
                          Missing
                        </Badge>
                      </>
                    )}
                  </>
                ),
              },
              { title: "Columns", cellElement: columnsText },
              { title: "Rows", cellElement: rowsCell, width: "1%" },
              {
                title: "",
                cellElement: (grant: Grant) => (
                  <RowActions align="end">
                    <Button
                      size="sm"
                      variant="secondary"
                      fullWidth={false}
                      aria-label="Effective access"
                      title="Effective access"
                      onClick={() => setEffective(grant)}
                    >
                      <FontAwesomeIcon icon={faUserCheck} />
                    </Button>
                    {canWrite && (
                      <>
                        <EditButton onClick={() => setDialog({ grant })} />
                        <GrantDeleteButton
                          grant={grant}
                          size="sm"
                          icon={faTrash}
                          label="Delete"
                          confirmLabel="Delete grant"
                        />
                      </>
                    )}
                  </RowActions>
                ),
              },
            ]}
            rows={items}
          />
        </div>
      )}
      {hasMore && (
        <div className="z-grants-more">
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
      {effective && (
        <EffectiveAccessDialog
          grant={effective}
          onClose={() => setEffective(null)}
        />
      )}
      {dialog && (
        <GrantDialog grant={dialog.grant} onClose={() => setDialog(null)} />
      )}
    </>
  );
};
