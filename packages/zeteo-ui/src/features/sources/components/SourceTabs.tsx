import { UploadOriginsPage } from "@/features/sources/upload/components/UploadOrigins";
import { MeasuresTab, MetricsTab } from "@/features/sources/measures";
import { useSourceContext } from "@/features/sources/hooks/context";
import { TableView, TablesList } from "@/features/sources/tables";
import { isUploadType, sourceHref } from "@/utils/sourceLabels";
import { RelationsList } from "@/features/sources/relations";
import { useUuidParam } from "@/lib/useUuidParam";
import { NotFound } from "@/components/NotFound";
import {
  UploadTablePage,
  UploadTables,
} from "@/features/sources/upload/components/UploadPages";

/** Tables: a database source's, or an upload's with its rows and loads. */
export const SourceTablesPage = () => {
  const { source, access } = useSourceContext();
  if (isUploadType(source.type)) return <UploadTables />;
  return (
    <TablesList
      sourceId={source.id}
      canEdit={access.canManage}
      tableHref={(id) => `${sourceHref(source.id)}/tables/${id}`}
      extraColumns={[
        {
          // The database's own statistics at the last refresh, not a count.
          title: "Rows (approx.)",
          minWidth: "9.5rem",
          align: "right",
          cellElement: (t) =>
            t.rowCount === null ? (
              <span className="z-muted">—</span>
            ) : (
              t.rowCount.toLocaleString()
            ),
        },
      ]}
    />
  );
};

/** One table: a database source's, or an upload's with re-upload and retyping. */
export const SourceTablePage = () => {
  const { source, access } = useSourceContext();
  const tableId = useUuidParam("tableId");
  if (!tableId) return <NotFound />;
  if (isUploadType(source.type)) return <UploadTablePage tableId={tableId} />;
  return (
    <TableView
      key={tableId}
      sourceId={source.id}
      tableId={tableId}
      canEdit={access.canManage}
      tablesHref={`${sourceHref(source.id)}/tables`}
      relationsHref={`${sourceHref(source.id)}/relations`}
    />
  );
};

/** Relations: an upload's tables are named without their schema. */
export const SourceRelationsPage = () => {
  const { source, access } = useSourceContext();
  return (
    <RelationsList
      sourceId={source.id}
      canEdit={access.canManage}
      catalogue={isUploadType(source.type) ? "upload" : "database"}
    />
  );
};

/** Upload Sources: only an upload source has one. */
export const SourceUploadsPage = () => {
  const { source } = useSourceContext();
  return isUploadType(source.type) ? <UploadOriginsPage /> : <NotFound />;
};

/** Measures: named calculations on a table; who writes them is `zeteo.measures.write`, who edits the editor list a sources admin or an upload's owner. */
export const SourceMeasuresPage = () => {
  const { source, access } = useSourceContext();
  return (
    <MeasuresTab
      sourceId={source.id}
      canWrite={access.canWriteMeasures}
      canManageEditors={access.canManageMeasureEditors}
    />
  );
};

/** Metrics: formulas over measures; the same editors and permissions as measures. */
export const SourceMetricsPage = () => {
  const { source, access } = useSourceContext();
  return (
    <MetricsTab
      sourceId={source.id}
      canWrite={access.canWriteMeasures}
      canManageEditors={access.canManageMeasureEditors}
    />
  );
};
