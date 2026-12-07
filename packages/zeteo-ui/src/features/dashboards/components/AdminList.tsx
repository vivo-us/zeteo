import { TransferDialog } from "@/components/sharing/TransferDialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { ShareDialog } from "@/components/sharing/ShareDialog";
import { ConfirmButton } from "@/components/ConfirmButton";
import { formatRelative } from "@/utils/formatRelative";
import { ErrorNotice } from "@/components/ErrorNotice";
import { PageHeader } from "@/components/PageHeader";
import { FilterChip } from "@/components/FilterChip";
import { useUrlFilters } from "@/lib/useUrlFilters";
import { formatDate } from "@/utils/formatDate";
import type { ApiError } from "@/lib/api";
import { useAuth } from "@tereo-io/react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import {
  faRightLeft,
  faShareNodes,
  faTrash,
  faUser,
} from "@fortawesome/free-solid-svg-icons";
import {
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
  RowActions,
  Spinner,
  Table,
  TableCellLink,
  TableFilters,
  type InfiniteScrollMenuFilter,
} from "@kosmeo-ui/react";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Filters {
  ownerId?: string;
}

const filtersOf = (params: URLSearchParams): Filters => {
  const id = params.get("ownerId");
  return { ownerId: id && UUID.test(id) ? id.toLowerCase() : undefined };
};

/** What the list needs of a dashboard or a saved panel. */
export interface AdminRow {
  id: string;
  name: string;
  description: string;
  owner: { id: string; name: string | null };
  shareCount?: number;
  updatedAt: string;
}

interface AdminListProps<T extends AdminRow> {
  title: string;
  objectType: "dashboard" | "saved_panel";
  /** What one is called in sentences: "dashboard", "saved panel". */
  noun: string;
  /** The row's link to its page; none for a saved panel (it has no page). */
  href?: (row: T) => string;
  /** Extra text after the name: where a saved panel is used. */
  extraColumn?: { title: string; cell: (row: T) => string };
  deleteText: (row: T) => string;
  useList: (filters: { ownerId?: string; q?: string }) => {
    items: T[];
    isLoading: boolean;
    error: ApiError | null;
    hasMore: boolean;
    loadMore: () => void;
  };
  useRemove: () => { mutateAsync: (id: string) => Promise<unknown> };
}

type Dialog = { kind: "share" | "transfer"; id: string } | null;

/** Every dashboard, or every saved panel, for admins: filter by owner or name; share, transfer, delete with write. */
export const AdminList = <T extends AdminRow>({
  title,
  objectType,
  noun,
  href,
  extraColumn,
  deleteText,
  useList,
  useRemove,
}: AdminListProps<T>) => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("zeteo.dashboards.write");
  // The directory needs zeteo.grants.read; a lookup by id needs only this.
  const canListPeople = hasPermission("zeteo.grants.read");
  const [filters, setFilters] = useUrlFilters(["ownerId"], filtersOf);
  const [search, setSearch] = useState("");
  const { items, isLoading, error, hasMore, loadMore } = useList({
    ...filters,
    q: search || undefined,
  });
  const remove = useRemove();
  const directory = useDirectory("admin", canListPeople);
  const [dialog, setDialog] = useState<Dialog>(null);
  const ownerRef = filters.ownerId
    ? ({ type: "user", id: filters.ownerId } as const)
    : null;
  const ownerName = (row: T) => row.owner.name ?? row.owner.id;

  // Owner chooses from the whole directory (users); without it, an owner from
  // the address is a chip.
  const ownerSelect = !!directory.data;
  const selectedOwner = filters.ownerId ? whoId("user", filters.ownerId) : "";
  // TableFilters starts over when its definitions change: they change only
  // with the directory and the owner chosen.
  const filterDefs = useMemo<InfiniteScrollMenuFilter[]>(
    () => [
      ...(directory.data
        ? [
            whoFilter(directory.data.data, {
              title: "Owner",
              dataKey: "owner",
              selected: selectedOwner,
              only: ["user"],
            }),
          ]
        : []),
      { type: "SEARCH", title: "Search", dataKey: "q" },
    ],
    [directory.data, selectedOwner]
  );
  const onFiltersChange = (params: Record<string, string>) => {
    setSearch(params["filter[q]"] ?? "");
    if (!ownerSelect) return;
    const ownerId = parseWho(params, "owner").principalId;
    if (ownerId !== filters.ownerId) setFilters({ ownerId });
  };

  return (
    <>
      <PageHeader title={title} divider={false} />
      <div className="z-list-toolbar">
        <div className="z-list-toolbar-filters z-sq-toolbar">
          {ownerRef && !ownerSelect && (
            <FilterChip
              clearLabel="Clear owner"
              onClear={() => setFilters({ ownerId: undefined })}
            >
              <PrincipalLabel refValue={ownerRef} />
            </FilterChip>
          )}
          {!directory.isLoading && (
            <div className="z-sq-tablefilters">
              <TableFilters filters={filterDefs} onChange={onFiltersChange} />
            </div>
          )}
        </div>
      </div>
      {!canListPeople && (
        <Alert variant="warning">
          Filtering by owner needs the Read grants permission.
        </Alert>
      )}
      <ErrorNotice error={directory.error} />
      <ErrorNotice error={error} />
      {isLoading ? (
        <Spinner size="lg" />
      ) : (
        <div className="z-actions-last z-sq-list">
          <Table<T>
            rowKey={(row) => row.id}
            emptyMessage={
              error ? undefined : (
                <EmptyState>
                  {filters.ownerId || search
                    ? `No ${noun}s match these filters.`
                    : `No ${noun}s yet.`}
                </EmptyState>
              )
            }
            columns={[
              {
                title: "Name",
                cellElement: (row) =>
                  href ? (
                    <TableCellLink as={Link} to={href(row)}>
                      <span className="z-sq-name">{row.name}</span>
                    </TableCellLink>
                  ) : (
                    <span className="z-sq-name">{row.name}</span>
                  ),
              },
              {
                title: "Description",
                cellElement: (row) =>
                  row.description ? (
                    <span className="z-sq-desc" title={row.description}>
                      {row.description}
                    </span>
                  ) : null,
              },
              {
                title: "Owner",
                cellElement: (row) => (
                  <span className="z-principal-cell">
                    <FontAwesomeIcon
                      className="z-principal-icon"
                      icon={faUser}
                      aria-hidden
                    />
                    {ownerName(row)}
                  </span>
                ),
              },
              ...(extraColumn
                ? [
                    {
                      title: extraColumn.title,
                      cellElement: (row: T) => extraColumn.cell(row),
                    },
                  ]
                : []),
              {
                title: "Shared with",
                cellElement: (row) =>
                  row.shareCount ? (
                    `${row.shareCount} ${row.shareCount === 1 ? "person or group" : "people or groups"}`
                  ) : (
                    <span className="z-muted">Not shared</span>
                  ),
              },
              {
                title: "Updated",
                cellElement: (row) => (
                  <time title={formatDate(row.updatedAt)}>
                    {formatRelative(row.updatedAt)}
                  </time>
                ),
              },
              ...(canWrite
                ? [
                    {
                      title: "",
                      cellElement: (row: T) => (
                        <RowActions align="end">
                          <Button
                            size="sm"
                            variant="secondary"
                            fullWidth={false}
                            aria-label="Share"
                            title="Share"
                            onClick={() =>
                              setDialog({ kind: "share", id: row.id })
                            }
                          >
                            <FontAwesomeIcon icon={faShareNodes} />
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            fullWidth={false}
                            aria-label="Transfer"
                            title="Transfer"
                            onClick={() =>
                              setDialog({ kind: "transfer", id: row.id })
                            }
                          >
                            <FontAwesomeIcon icon={faRightLeft} />
                          </Button>
                          <ConfirmButton
                            danger
                            size="sm"
                            icon={faTrash}
                            label="Delete"
                            confirmTitle={`Delete this ${noun}?`}
                            confirmText={deleteText(row)}
                            confirmLabel="Delete"
                            onConfirm={() => remove.mutateAsync(row.id)}
                          />
                        </RowActions>
                      ),
                    },
                  ]
                : []),
            ]}
            rows={items}
          />
        </div>
      )}
      {hasMore && (
        <div className="z-sq-more">
          <Button variant="secondary" fullWidth={false} onClick={loadMore}>
            Load more
          </Button>
        </div>
      )}
      {dialog?.kind === "share" && (
        <ShareDialog
          objectType={objectType}
          id={dialog.id}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "transfer" && (
        <TransferDialog
          objectType={objectType}
          id={dialog.id}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
};
