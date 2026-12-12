import { useDeleteUploadSource } from "@/features/sources/upload/api/uploads";
import { useRefreshSource } from "@/features/sources/api/useRefreshSource";
import { SourceForm } from "@/features/sources/components/SourceForm";
import type { SourceAccess } from "@/features/sources/hooks/access";
import { ConfirmButton } from "@/components/ConfirmButton";
import type { Source, SyncSummary } from "@/types/sources";
import { useAllTables } from "@/hooks/tables/useAllTables";
import { ErrorNotice } from "@/components/ErrorNotice";
import { useManagedEnabled } from "@/lib/useUiConfig";
import { sourceHref } from "@/utils/sourceLabels";
import { TransferDialog } from "./TransferDialog";
import { Alert, Button } from "@kosmeo-ui/react";
import { useNavigate } from "react-router";
import type { ApiError } from "@/lib/api";
import { MY_DATA_HREF } from "./labels";
import { useState } from "react";

const tablesSynced = (summary: SyncSummary) => {
  const live = summary.tables.filter((t) => !t.missing);
  const failing = live.filter((t) => t.error).length;
  const n = live.length;
  const synced = `Synced ${n} ${n === 1 ? "table" : "tables"}`;
  return failing > 0 ? `${synced}; ${failing} failing` : synced;
};

/**
 * An upload's header actions (Sync now for a source with Google Sheets tables, Add tables, New table, Add merged table, Transfer, Edit, Delete) and the
 * dialogs they open: for its owner or a sources admin, until it is deleted.
 */
export const useUploadActions = (source: Source, access: SourceAccess) => {
  const navigate = useNavigate();
  const managedOn = useManagedEnabled() === true;
  const remove = useDeleteUploadSource();
  const [dialog, setDialog] = useState<"edit" | "transfer" | null>(null);
  const close = () => setDialog(null);
  const refresh = useRefreshSource(source.id);
  const { tables: all } = useAllTables(source.id);
  const tables = all.filter((t) => t.missingSince === null);
  // The server syncs a source that has any Sheets table not removed, live or
  // missing (a restored tab revives its table); a removed table is missing
  // too, and `sync` is on the source exactly when one is not removed.
  const sheets = all.filter((t) => t.origin?.kind === "google-sheets");
  const hasSheets =
    sheets.some((t) => t.missingSince === null) ||
    (sheets.length > 0 && source.sync !== undefined);
  const canMerge =
    !source.archivedAt &&
    tables.filter((t) => t.origin?.kind !== "merged").length >= 2;
  const [synced, setSynced] = useState<SyncSummary | null>(null);
  const [syncError, setSyncError] = useState<ApiError | null>(null);

  const syncNow = () => {
    if (refresh.isPending) return;
    setSynced(null);
    setSyncError(null);
    refresh.mutate(undefined, {
      // For a source with Sheets tables the server answers with what it synced.
      onSuccess: (result) => "syncedAt" in result && setSynced(result),
      onError: setSyncError,
    });
  };

  const actions = access.canManage && (
    <div className="z-source-actions">
      {hasSheets && (
        <Button
          size="sm"
          variant="secondary"
          fullWidth={false}
          isLoading={refresh.isPending}
          disabled={refresh.isPending}
          onClick={syncNow}
        >
          Sync now
        </Button>
      )}
      <Button
        size="sm"
        variant="secondary"
        fullWidth={false}
        onClick={() => navigate(`${sourceHref(source.id)}/add`)}
      >
        Add tables
      </Button>
      {managedOn && (
        <Button
          size="sm"
          variant="secondary"
          fullWidth={false}
          onClick={() => navigate(`${sourceHref(source.id)}/managed/new`)}
        >
          New table
        </Button>
      )}
      {canMerge && (
        <Button
          size="sm"
          variant="secondary"
          fullWidth={false}
          onClick={() => navigate(`${sourceHref(source.id)}/merged/new`)}
        >
          Add merged table
        </Button>
      )}
      <Button
        size="sm"
        variant="secondary"
        fullWidth={false}
        onClick={() => setDialog("transfer")}
      >
        Transfer
      </Button>
      <Button size="sm" fullWidth={false} onClick={() => setDialog("edit")}>
        Edit
      </Button>
      <span className="z-source-actions-gap" />
      <ConfirmButton
        label="Delete"
        size="sm"
        danger
        confirmTitle="Delete source"
        confirmText={`Delete "${source.name}" and all its data? Zeteo holds the only copy, so it cannot be recovered. Saved queries and dashboards using it stop working.`}
        confirmLabel="Delete source"
        onConfirm={async () => {
          await remove.mutateAsync(source.id);
          navigate(access.isOwner ? MY_DATA_HREF : "/sources");
        }}
      />
    </div>
  );

  const dialogs = (
    <>
      {syncError?.code === "sync_too_soon" ? (
        <div className="z-source-result">
          <Alert variant="warning">Synced less than a minute ago</Alert>
        </div>
      ) : syncError?.code === "nothing_to_sync" ? (
        <div className="z-source-result">
          <Alert variant="warning">
            This source has no Google Sheets to sync
          </Alert>
        </div>
      ) : (
        <ErrorNotice error={syncError} />
      )}
      {synced && (
        <div className="z-source-result">
          <Alert
            variant={synced.tables.some((t) => t.error) ? "warning" : "success"}
          >
            {tablesSynced(synced)}
          </Alert>
        </div>
      )}
      {dialog === "edit" && (
        <SourceForm
          source={source}
          title="Edit source"
          dialog={{ onDone: close }}
          upload={{ canSetLimits: access.canSetLimits }}
        />
      )}
      {dialog === "transfer" && (
        <TransferDialog
          source={source}
          onClose={close}
          onDone={() => access.isOwner && navigate(MY_DATA_HREF)}
        />
      )}
    </>
  );

  return { actions, dialogs };
};
