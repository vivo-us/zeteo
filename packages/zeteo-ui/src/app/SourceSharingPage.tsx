import { NoAccessSection } from "@/components/NoAccessSection";
import { useAllTables } from "@/hooks/tables/useAllTables";
import { useSourceContext } from "@/features/sources";
import { isUploadType } from "@/utils/sourceLabels";
import { SourceGrants } from "@/features/grants";
import { NotFound } from "@/components/NotFound";

/** Shared with: every grant on the source's tables, an upload owner's own included. */
export const SourceSharingPage = () => {
  const { source, access } = useSourceContext();
  const upload = isUploadType(source.type);
  const { tables } = useAllTables(
    access.canSeeSharing ? source.id : undefined,
    {
      includeMissing: false,
    }
  );
  if (!access.canSeeSharing) {
    // An upload's sharing is its owner's business: not found to anyone else.
    return upload ? (
      <NotFound />
    ) : (
      <NoAccessSection permission="zeteo.grants.read" />
    );
  }
  // The schema names a table only where it tells tables apart.
  const showSchema =
    !upload && new Set(tables.map((t) => t.schema_name)).size > 1;
  return (
    <SourceGrants
      sourceId={source.id}
      tables={tables.map((t) => ({
        id: t.id,
        name: showSchema ? `${t.schema_name}.${t.name}` : t.name,
        missing: t.missing_since !== null,
      }))}
      canShare={access.canShare}
      canRemove={access.canRemoveGrants}
    />
  );
};
