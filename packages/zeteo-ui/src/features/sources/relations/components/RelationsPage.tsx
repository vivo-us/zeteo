import { useDeleteRelation } from "@/features/sources/relations/api/useDeleteRelation";
import { useAllRelations } from "@/features/sources/relations/api/useAllRelations";
import { useCanEditCatalogue } from "@/features/sources/tables";
import { RenameRelationDialog } from "./RenameRelationDialog";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { ConfirmButton } from "@/components/ConfirmButton";
import { useAllTables } from "@/hooks/tables/useAllTables";
import { ErrorNotice } from "@/components/ErrorNotice";
import { EditButton } from "@/components/EditButton";
import { useUuidParam } from "@/lib/useUuidParam";
import type { Relation } from "@/types/relations";
import { NotFound } from "@/components/NotFound";
import { RelationForm } from "./RelationForm";
import { type Table } from "@/types/tables";
import { useMemo, useState } from "react";
import "./styles.css";
import {
  Badge,
  Button,
  EmptyState,
  RowActions,
  Spinner,
  Table as DataTable,
  TableFilters,
  type InfiniteScrollMenuFilter,
} from "@kosmeo-ui/react";

export const RelationsPage = () => {
  const sourceId = useUuidParam("sourceId");
  return sourceId ? <DatabaseRelations sourceId={sourceId} /> : <NotFound />;
};

const DatabaseRelations = ({ sourceId }: { sourceId: string }) => (
  <RelationsList sourceId={sourceId} canEdit={useCanEditCatalogue(sourceId)} />
);

export interface RelationsListProps {
  sourceId: string;
  /** Whether the caller may declare, rename and delete relations. */
  canEdit: boolean;
  /** `upload`: an upload source, whose tables are named without their schema. */
  catalogue?: "database" | "upload";
}

type FilterParams = Record<string, string>;

const TableName = ({
  table,
  id,
  loading,
  schema,
}: {
  table: Table | undefined;
  id: string;
  /** The tables are still loading: a placeholder, not the raw id. */
  loading: boolean;
  /** Whether to show the schema before the name. */
  schema: boolean;
}) =>
  table ? (
    <span className="z-relation-table">
      {schema && <span className="z-muted">{table.schemaName}.</span>}
      {table.name}
    </span>
  ) : loading ? (
    <span className="z-muted">…</span>
  ) : (
    <code>{id}</code>
  );

/** `id` when both sides share their column names, else `a, b → c, d`. */
const keys = (r: Relation) =>
  r.fromColumns.join(",") === r.toColumns.join(",")
    ? r.fromColumns.join(", ")
    : `${r.fromColumns.join(", ")} → ${r.toColumns.join(", ")}`;

/** A source's relations: the Relations tab of a database source, and of an upload source. */
export const RelationsList = ({
  sourceId,
  canEdit,
  catalogue = "database",
}: RelationsListProps) => {
  const database = catalogue === "database";
  const { relations, isLoading, error } = useAllRelations(sourceId);
  const {
    tables,
    isLoading: tablesLoading,
    error: tablesError,
  } = useAllTables(sourceId);
  const del = useDeleteRelation(sourceId);
  const [declaring, setDeclaring] = useState(false);
  const [renaming, setRenaming] = useState<Relation | null>(null);
  const [params, setParams] = useState<FilterParams>({});

  const byId = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);
  // The schema names a table only where it tells tables apart: a database
  // source reading more than one schema.
  const showSchema =
    database && new Set(tables.map((t) => t.schemaName)).size > 1;
  const label = (id: string) => {
    const t = byId.get(id);
    if (!t) return id;
    return showSchema ? `${t.schemaName}.${t.name}` : t.name;
  };

  // Only tables that take part in a relation; a stable key so the filter
  // definitions reset only when that set really changes.
  const tableKey = [
    ...new Set(relations.flatMap((r) => [r.fromTableId, r.toTableId])),
  ]
    .filter((id) => byId.has(id))
    .sort((a, b) => label(a).localeCompare(label(b)))
    .join(",");
  const filters = useMemo<InfiniteScrollMenuFilter[]>(
    () => [
      { type: "SEARCH", title: "Search", dataKey: "q" },
      {
        type: "SELECT",
        title: "Table",
        dataKey: "table",
        options: (tableKey ? tableKey.split(",") : []).map((id) => ({
          id,
          name: label(id),
          selected: false,
        })),
      },
      {
        type: "SELECT",
        title: "Returns",
        dataKey: "returns",
        options: [
          { id: "one", name: "One", selected: false },
          { id: "many", name: "Many", selected: false },
        ],
      },
      {
        type: "SELECT",
        title: "Origin",
        dataKey: "origin",
        options: [
          { id: "discovered", name: "Discovered", selected: false },
          { id: "declared", name: "Declared", selected: false },
        ],
      },
    ],
    // label reads byId, which tableKey already reflects.
    [tableKey]
  );

  const q = params["filter[q]"]?.toLowerCase();
  const table = params["filter[table]"];
  const returns = params["filter[returns]"];
  const origin = params["filter[origin]"];
  const shown = relations.filter(
    (r) =>
      (!q ||
        r.name.toLowerCase().includes(q) ||
        label(r.fromTableId).toLowerCase().includes(q) ||
        label(r.toTableId).toLowerCase().includes(q)) &&
      (!table || r.fromTableId === table || r.toTableId === table) &&
      (!returns || (returns === "many") === r.toMany) &&
      (!origin || r.origin === origin)
  );
  const anyDeclared = shown.some((r) => r.origin === "declared");

  return (
    <>
      <div className="z-list-toolbar">
        <div className="z-list-toolbar-filters">
          <TableFilters filters={filters} onChange={setParams} />
        </div>
        <div className="z-list-toolbar-side">
          {canEdit && (
            <Button
              size="sm"
              fullWidth={false}
              disabled={tablesLoading || !!tablesError}
              onClick={() => setDeclaring(true)}
            >
              Declare relation
            </Button>
          )}
        </div>
      </div>
      {canEdit && declaring && (
        <RelationForm
          sourceId={sourceId}
          tables={tables.filter((t) => !t.missingSince)}
          {...(!showSchema && { getTableLabel: (t: Table) => t.name })}
          onDeclared={() => setDeclaring(false)}
          onClose={() => setDeclaring(false)}
        />
      )}
      {renaming && (
        <RenameRelationDialog
          sourceId={sourceId}
          relation={renaming}
          onClose={() => setRenaming(null)}
        />
      )}
      <ErrorNotice error={error} />
      <ErrorNotice error={tablesError} />
      {isLoading ? (
        <Spinner size="lg" />
      ) : (
        <div className="z-wrap z-relations-list">
          <DataTable<Relation>
            rowKey={(relation) => relation.id}
            emptyMessage={
              error ? undefined : relations.length === 0 ? (
                <EmptyState>
                  No relations yet. Refresh the catalogue to discover them, or
                  declare one.
                </EmptyState>
              ) : (
                <EmptyState>No relations match these filters.</EmptyState>
              )
            }
            columns={[
              {
                title: "From",
                cellElement: (r) => (
                  <TableName
                    table={byId.get(r.fromTableId)}
                    id={r.fromTableId}
                    loading={tablesLoading}
                    schema={showSchema}
                  />
                ),
              },
              {
                title: "Join as",
                cellElement: (r) => (
                  <span className="z-relation-name">
                    <strong>{r.name}</strong>
                    {r.origin === "declared" && (
                      <Badge size="sm" variant="secondary">
                        Declared
                      </Badge>
                    )}
                    {r.enforced && (
                      <Badge size="sm" variant="secondary">
                        Enforced
                      </Badge>
                    )}
                    {r.missingSince && (
                      <Badge size="sm" variant="warning">
                        Missing
                      </Badge>
                    )}
                  </span>
                ),
              },
              {
                title: "To",
                cellElement: (r) => (
                  <TableName
                    table={byId.get(r.toTableId)}
                    id={r.toTableId}
                    loading={tablesLoading}
                    schema={showSchema}
                  />
                ),
              },
              {
                title: "On",
                cellElement: (r) => <code className="z-muted">{keys(r)}</code>,
              },
              {
                title: "Returns",
                cellElement: (r) => (r.toMany ? "Many" : "One"),
              },
              ...(canEdit && anyDeclared
                ? [
                    {
                      title: "",
                      cellElement: (r: Relation) =>
                        r.origin === "declared" ? (
                          <RowActions align="end">
                            <EditButton onClick={() => setRenaming(r)} />
                            <ConfirmButton
                              danger
                              size="sm"
                              icon={faTrash}
                              label="Delete"
                              confirmTitle="Delete this relation?"
                              confirmText={`Queries can no longer join through ${r.name}. Grants are not affected.`}
                              confirmLabel="Delete relation"
                              onConfirm={() => del.mutateAsync(r.id)}
                            />
                          </RowActions>
                        ) : null,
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
