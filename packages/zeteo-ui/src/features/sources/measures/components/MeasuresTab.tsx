import { useDeleteMeasure } from "@/features/sources/measures/api/useDeleteMeasure";
import { useMeasureAccess } from "@/features/sources/measures/api/useMeasureAccess";
import { useMeasures } from "@/features/sources/measures/api/useMeasures";
import { MeasureEditorsDialog } from "./MeasureEditorsDialog";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ErrorNotice } from "@/components/ErrorNotice";
import { EditButton } from "@/components/EditButton";
import { useNavigate } from "react-router";
import { useState } from "react";
import "./styles.css";
import {
  isRedacted,
  type Measure,
  type MeasureListItem,
} from "@/features/sources/measures/api/types";
import {
  Badge,
  Button,
  EmptyState,
  RowActions,
  Spinner,
  Table,
  TableFilters,
  type InfiniteScrollMenuFilter,
} from "@kosmeo-ui/react";

const FILTERS: InfiniteScrollMenuFilter[] = [
  { type: "SEARCH", title: "Search", dataKey: "q" },
];

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const usedText = (m: Measure) =>
  m.usedBy
    ? `${plural(m.usedBy.savedQueries, "saved query", "saved queries")} and ${plural(m.usedBy.panels, "panel", "panels")}`
    : null;

interface MeasuresTabProps {
  sourceId: string;
  /**
   * May hold `zeteo.measures.write` on a source that is not archived; the
   * measure access's `canEdit` (being an editor) decides whether the actions show.
   */
  canWrite: boolean;
  /** Replaces the editor list: a sources admin, or an upload's owner. */
  canManageEditors: boolean;
}

const nameOf = (m: MeasureListItem) => m.name;

/** A source's Measures tab; creating and changing a measure are pages of their own. */
export const MeasuresTab = ({
  sourceId,
  canWrite,
  canManageEditors,
}: MeasuresTabProps) => {
  const { data, isLoading, error } = useMeasures(sourceId);
  // The server knows whether the caller is on the editor list.
  const { data: access } = useMeasureAccess(sourceId);
  const canEdit = canWrite && !!access?.canEdit;
  const joinHint =
    canWrite && !!access && !access.canEdit && access.canManageEditors;
  const del = useDeleteMeasure(sourceId);
  const [params, setParams] = useState<Record<string, string>>({});
  const navigate = useNavigate();
  const base = `/sources/${sourceId}/measures`;
  const [managing, setManaging] = useState(false);

  const q = params["filter[q]"]?.toLowerCase();
  const shown = (data ?? []).filter(
    (m) =>
      !q ||
      m.name.toLowerCase().includes(q) ||
      m.table.toLowerCase().includes(q) ||
      m.description.toLowerCase().includes(q)
  );

  return (
    <>
      <div className="z-list-toolbar">
        <div className="z-list-toolbar-filters">
          <TableFilters filters={FILTERS} onChange={setParams} />
        </div>
        <div className="z-list-toolbar-side">
          <div className="z-measure-name">
            {canManageEditors && (
              <Button
                size="sm"
                variant="secondary"
                fullWidth={false}
                onClick={() => setManaging(true)}
              >
                Editors
              </Button>
            )}
            {canEdit && (
              <Button
                size="sm"
                fullWidth={false}
                onClick={() => navigate(`${base}/new`)}
              >
                New measure
              </Button>
            )}
          </div>
        </div>
      </div>
      {joinHint && (
        <p className="z-note z-list-hint">
          Only this source's editors create or change measures: add yourself
          under Editors.
        </p>
      )}
      {managing && (
        <MeasureEditorsDialog
          sourceId={sourceId}
          onClose={() => setManaging(false)}
        />
      )}
      <ErrorNotice error={error} />
      {isLoading ? (
        <Spinner size="lg" />
      ) : (
        <div className={canEdit ? "z-wrap z-actions-last" : "z-wrap"}>
          <Table<MeasureListItem>
            rowKey={nameOf}
            emptyMessage={
              error ? undefined : (data ?? []).length === 0 ? (
                <EmptyState>No measures yet.</EmptyState>
              ) : (
                <EmptyState>No measures match this search.</EmptyState>
              )
            }
            columns={[
              {
                title: "Name",
                cellElement: (m) => (
                  <div>
                    <span className="z-measure-name">
                      <strong>{m.name}</strong>
                      {!m.usable && (
                        <Badge size="sm" variant="secondary">
                          Not usable by you
                        </Badge>
                      )}
                      {!isRedacted(m) && m.broken && (
                        <span title={m.broken.message}>
                          <Badge size="sm" variant="danger">
                            Broken
                          </Badge>
                        </span>
                      )}
                    </span>
                    {!isRedacted(m) && m.broken && (
                      <span className="z-measure-broken">
                        {m.broken.message}
                      </span>
                    )}
                  </div>
                ),
              },
              { title: "Table", cellElement: (m) => <code>{m.table}</code> },
              { title: "Description", cellElement: (m) => m.description },
              {
                title: "Used by",
                cellElement: (m) =>
                  (!isRedacted(m) && usedText(m)) || (
                    <span className="z-muted">—</span>
                  ),
              },
              ...(canEdit
                ? [
                    {
                      title: "",
                      cellElement: (m: MeasureListItem) =>
                        isRedacted(m) ? null : (
                          <RowActions align="end">
                            <EditButton
                              onClick={() => navigate(`${base}/${m.id}/edit`)}
                            />
                            <ConfirmButton
                              danger
                              size="sm"
                              icon={faTrash}
                              label="Delete"
                              confirmTitle="Delete this measure?"
                              confirmText={
                                m.usedBy &&
                                (m.usedBy.savedQueries > 0 ||
                                  m.usedBy.panels > 0)
                                  ? `${m.name} is used by ${usedText(m)}; they will stop working. A measure other measures use cannot be deleted.`
                                  : `No saved query or panel uses ${m.name}. A measure other measures use cannot be deleted.`
                              }
                              confirmLabel="Delete measure"
                              onConfirm={() => del.mutateAsync(m.id)}
                            />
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
