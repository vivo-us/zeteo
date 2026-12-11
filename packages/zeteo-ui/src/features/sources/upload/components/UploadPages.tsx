import { LimitSections } from "@/features/sources/components/LimitSections";
import { Badge, BorderedSection, Button, Tooltip } from "@kosmeo-ui/react";
import { useSourceContext } from "@/features/sources/hooks/context";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { Facts, When, type Row } from "@/components/Facts";
import { ConfirmButton } from "@/components/ConfirmButton";
import { useAllTables } from "@/hooks/tables/useAllTables";
import { useLayoutEffect, useRef, useState } from "react";
import { columnTypeName, RETYPE_WARNING } from "./labels";
import { PrincipalLabel } from "@/components/principals";
import { useTable } from "@/hooks/tables/useTable";
import { sourceHref } from "@/utils/sourceLabels";
import { LoadFailure } from "./CastFailedNotice";
import { nameProblem } from "@/utils/queryName";
import { MergedDetail } from "./MergedDetail";
import { type Table } from "@/types/tables";
import { useNavigate } from "react-router";
import { formatBytes } from "./labels";
import "./styles.css";
import {
  useRemoveTable,
  useUpdateColumn,
} from "@/features/sources/upload/api/uploads";
import {
  FILE_COLUMN_TYPES,
  type UpdateColumn,
} from "@/features/sources/upload/api/types";
import {
  ManagedColumnActions,
  ManagedHeaderActions,
  ManagedKeyNote,
  TableView,
  TablesList,
  managedColumnNote,
  type ColumnEditing,
} from "@/features/sources/tables";

/** A sync interval in words: 60 → "Every hour", 90 → "Every 90 minutes". */
export const intervalName = (minutes: number): string =>
  minutes === 60
    ? "Every hour"
    : minutes % 60 === 0
      ? `Every ${minutes / 60} hours`
      : `Every ${minutes} minutes`;

/**
 * A tab's (or an xlsx sheet's) name on one line, at most 15rem wide: a longer
 * one ends in "…" and shows in full in a tooltip; one that fits has none.
 */
const OriginTab = ({ name }: { name: string }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setCut(el.scrollWidth > el.clientWidth);
  }, [name]);
  return (
    <Tooltip
      disabled={!cut}
      content={<span className="z-wide-tip">{name}</span>}
    >
      <span ref={ref} className="z-fs-origin-tab">
        {name}
      </span>
    </Tooltip>
  );
};

/** Where a table came from: its file, its spreadsheet tab, or its members; and a failing sync. */
const OriginCell = ({ table }: { table: Table }) => {
  const { origin } = table;
  return (
    <span className="z-fs-origin">
      {origin?.kind === "file" ? (
        <span className="z-fs-origin-name">
          <Tooltip
            content={<span className="z-wide-tip">{origin.filename}</span>}
          >
            <span>File Upload</span>
          </Tooltip>
          {origin.tabTitle && <OriginTab name={origin.tabTitle} />}
        </span>
      ) : origin?.kind === "google-sheets" ? (
        <span className="z-fs-origin-name">
          <Tooltip
            content={
              <span className="z-wide-tip">{origin.spreadsheetTitle}</span>
            }
          >
            <a href={origin.url} target="_blank" rel="noopener noreferrer">
              Google Sheet
            </a>
          </Tooltip>
          {origin.tabTitle && <OriginTab name={origin.tabTitle} />}
        </span>
      ) : origin?.kind === "managed" ? (
        "Managed"
      ) : origin?.kind === "merged" ? (
        `Merged · ${origin.members} ${origin.members === 1 ? "table" : "tables"}`
      ) : (
        <span className="z-muted">—</span>
      )}
      {table.syncError && (
        <Tooltip
          content={
            <span className="z-wide-tip">
              {table.syncError.message || table.syncError.code}
            </span>
          }
        >
          <span>
            <Badge size="sm" variant="danger">
              Sync failing
            </Badge>
          </span>
        </Tooltip>
      )}
    </span>
  );
};

/** An upload's overview: its data and owner, and its limits, laid out as a database source's. */
export const UploadOverview = () => {
  const { source, access } = useSourceContext();
  const { tables } = useAllTables(source.id, { includeMissing: false });
  return (
    <div className="z-source-overview">
      <div className="z-source-column">
        <LimitSections source={source} />
      </div>
      <div className="z-source-column">
        <BorderedSection title="Data" as="h2">
          <Facts
            rows={[
              [
                "Owner",
                access.isOwner ? (
                  "You"
                ) : source.ownerId ? (
                  <PrincipalLabel
                    refValue={{ type: "user", id: source.ownerId }}
                  />
                ) : (
                  "—"
                ),
              ],
              [
                "Size",
                source.sizeBytes === null ? "—" : formatBytes(source.sizeBytes),
              ],
              ["Tables", tables.length.toLocaleString()],
              ...(source.sync
                ? [
                    ["Sync", intervalName(source.sync.intervalMinutes)] as Row,
                    [
                      "Last synced",
                      source.lastRefreshedAt ? (
                        <When iso={source.lastRefreshedAt} />
                      ) : (
                        "Not yet"
                      ),
                    ] as Row,
                  ]
                : []),
              ["Added", <When iso={source.createdAt} />],
              ...(source.archivedAt
                ? [["Deleted", <When iso={source.archivedAt} />] as Row]
                : []),
            ]}
          />
        </BorderedSection>
      </div>
    </div>
  );
};

/** An upload's tables: the database source's list, with each table's rows and last load. */
export const UploadTables = () => {
  const { source, access } = useSourceContext();
  return (
    <TablesList
      sourceId={source.id}
      canEdit={access.canManage}
      catalogue="upload"
      tableHref={(id) => `${sourceHref(source.id)}/tables/${id}`}
      extraColumns={[
        {
          title: "Origin",
          minWidth: "10rem",
          cellElement: (t) => <OriginCell table={t} />,
        },
        {
          title: "Rows",
          minWidth: "5rem",
          align: "right",
          cellElement: (t) => t.rowCount?.toLocaleString() ?? "—",
        },
        {
          title: "Last loaded",
          minWidth: "9rem",
          cellElement: (t) => (
            <span className="z-fs-nowrap">
              <When iso={t.lastLoadedAt} />
            </span>
          ),
        },
      ]}
    />
  );
};

/** An upload table's own actions, beside the table page's "Edit descriptions". */
const TableActions = ({
  sourceId,
  tableId,
}: {
  sourceId: string;
  tableId: string;
}) => {
  const navigate = useNavigate();
  const remove = useRemoveTable(sourceId);
  const { data: table } = useTable(sourceId, tableId);
  const { tables } = useAllTables(sourceId, { includeMissing: false });
  const base = sourceHref(sourceId);
  if (!table || table.missingSince) return null;
  return (
    <>
      {table.managed && (
        <ManagedHeaderActions sourceId={sourceId} table={table} />
      )}
      {table.origin?.kind !== "google-sheets" &&
        !table.merged &&
        !table.managed && (
          <Button
            size="sm"
            variant="secondary"
            fullWidth={false}
            onClick={() => navigate(`${base}/tables/${table.id}/reupload`)}
          >
            Re-upload
          </Button>
        )}
      {tables.length > 1 && (
        <ConfirmButton
          danger
          size="sm"
          icon={faTrash}
          label={`Remove ${table.name}`}
          confirmTitle="Remove table"
          confirmText={`Remove ${table.name} and its data? Grants on it stay but give no access, and saved queries using it stop working.`}
          confirmLabel="Remove table"
          onConfirm={async () => {
            await remove.mutateAsync(table.id);
            navigate(`${base}/tables`);
          }}
        />
      )}
    </>
  );
};

const TYPE_CHOICES = FILE_COLUMN_TYPES.map((t) => ({
  id: t,
  label: columnTypeName(t),
}));

/** One upload table: the database source's table page, with re-upload, removal, renaming and retyping. */
export const UploadTablePage = ({ tableId }: { tableId: string }) => {
  const { source, access } = useSourceContext();
  const updateColumn = useUpdateColumn(source.id, tableId);
  const base = sourceHref(source.id);
  const { data: table } = useTable(source.id, tableId);
  const merged = table?.merged ?? null;
  const columnEditing: ColumnEditing = {
    types: TYPE_CHOICES,
    nameProblem,
    // A new type reloads the table from its stored values; a value that
    // does not fit fails it with the rows, and nothing changes.
    saveColumn: (columnId, change) =>
      updateColumn.mutateAsync({
        columnId,
        body: change as UpdateColumn,
      }),
    retypeWarning: `${RETYPE_WARNING} The table is reloaded with the new type; if a value does not fit, nothing changes.`,
    failure: (error) => <LoadFailure error={error} rowsOf="table" />,
  };
  return (
    <TableView
      key={tableId}
      sourceId={source.id}
      tableId={tableId}
      canEdit={access.canManage}
      catalogue="upload"
      tablesHref={`${base}/tables`}
      relationsHref={`${base}/relations`}
      headerActions={
        access.canManage && (
          <TableActions sourceId={source.id} tableId={tableId} />
        )
      }
      columnNote={(c) =>
        table?.managed
          ? managedColumnNote(c)
          : c.originalName &&
            c.originalName !== c.name && (
              <span className="z-muted" title="Header in the file">
                {c.originalName}
              </span>
            )
      }
      columnActions={
        access.canManage && table?.managed
          ? (c) => (
              <ManagedColumnActions
                sourceId={source.id}
                table={table}
                column={c}
              />
            )
          : undefined
      }
      // A merged table's columns come from its definition: edit it there.
      columnEditing={
        access.canManage && !merged && !table?.managed
          ? columnEditing
          : undefined
      }
      aside={
        table?.managed ? (
          <ManagedKeyNote table={table} />
        ) : (
          merged && (
            <MergedDetail
              sourceId={source.id}
              tableId={tableId}
              merged={merged}
              canEdit={access.canManage}
            />
          )
        )
      }
    />
  );
};
