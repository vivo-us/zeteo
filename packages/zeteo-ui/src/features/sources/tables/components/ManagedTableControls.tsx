import { useUpdateTable } from "@/features/sources/tables/api/useUpdateTable";
import { useDropManagedColumn } from "@/features/sources/tables/api/managed";
import { ManagedColumnDialog } from "./ManagedColumnDialog";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ManagedErrorNotice } from "./ManagedErrorNotice";
import type { Column, TableDetail } from "@/types/tables";
import { EditButton } from "@/components/EditButton";
import { useState } from "react";
import "./managed.css";
import {
  KEY_TYPES,
  SYSTEM_COLUMNS,
  strategyLabel,
} from "@/features/sources/tables/utils/managedDesign";
import {
  Badge,
  Button,
  Modal,
  RowActions,
  SearchSelect,
} from "@kosmeo-ui/react";

/** Beside a managed column's name: what its definition adds (unique, allowed values). */
export const managedColumnNote = (column: Column) => {
  const m = column.managed;
  if (!m || SYSTEM_COLUMNS.includes(column.name)) return null;
  return (
    <>
      {m.unique && (
        <Badge size="sm" variant="secondary">
          Unique
        </Badge>
      )}
      {m.enumValues && (
        <span className="z-muted z-managed-enum" title="Allowed values">
          {m.enumValues.map((v) => (
            <Badge key={v} size="sm" variant="secondary">
              {v}
            </Badge>
          ))}
        </span>
      )}
    </>
  );
};

const namesOf = (table: TableDetail, except?: string) =>
  table.columns
    .filter((c) => !c.missingSince && c.id !== except)
    .map((c) => c.name);

/** A managed table's own header actions: add a column, change its key. */
export const ManagedHeaderActions = ({
  sourceId,
  table,
}: {
  sourceId: string;
  table: TableDetail;
}) => {
  const [dialog, setDialog] = useState<"column" | "key" | null>(null);
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        fullWidth={false}
        onClick={() => setDialog("column")}
      >
        Add column
      </Button>
      <Button
        size="sm"
        variant="secondary"
        fullWidth={false}
        onClick={() => setDialog("key")}
      >
        Change key
      </Button>
      {dialog === "column" && (
        <ManagedColumnDialog
          sourceId={sourceId}
          tableId={table.id}
          otherNames={namesOf(table)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "key" && (
        <KeyDialog
          sourceId={sourceId}
          table={table}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
};

interface KeyChoice {
  id: string;
  label: string;
}

const KeyDialog = ({
  sourceId,
  table,
  onClose,
}: {
  sourceId: string;
  table: TableDetail;
  onClose: () => void;
}) => {
  const update = useUpdateTable(sourceId, table.id);
  const current = table.columns.find(
    (c) => c.id === table.managed?.primaryKeyColumnId
  );
  const choices: KeyChoice[] = table.columns
    .filter(
      (c) =>
        !c.missingSince &&
        (c.name === "id" ||
          (!SYSTEM_COLUMNS.includes(c.name) &&
            c.managed &&
            KEY_TYPES.includes(c.managed.type)))
    )
    .map((c) => ({ id: c.name, label: c.name }));
  const [chosen, setChosen] = useState<string>(current?.name ?? "id");
  const save = () =>
    update.mutateAsync({ primaryKey: chosen }).then(onClose, () => undefined);
  return (
    <Modal
      show
      title="Change the primary key"
      onClose={onClose}
      dismissible={!update.isPending}
      footerButtons={[
        <Button
          key="cancel"
          variant="secondary"
          fullWidth={false}
          disabled={update.isPending}
          onClick={onClose}
        >
          Cancel
        </Button>,
        <Button
          key="save"
          fullWidth={false}
          isLoading={update.isPending}
          disabled={update.isPending || chosen === current?.name}
          onClick={() => void save()}
        >
          Change key
        </Button>,
      ]}
    >
      <ManagedErrorNotice error={update.error} />
      <SearchSelect<KeyChoice>
        label="Primary key"
        value={choices.find((c) => c.id === chosen) ?? null}
        options={choices}
        getOptionLabel={(c) => c.label}
        getOptionKey={(c) => c.id}
        onSelect={(c) => setChosen(c.id)}
      />
      <p className="z-muted z-managed-note">
        The column must be required and unique across every row, and no foreign
        key may point at the current key.
      </p>
    </Modal>
  );
};

/** Change and drop for one managed column (not the system columns, not missing ones). */
export const ManagedColumnActions = ({
  sourceId,
  table,
  column,
}: {
  sourceId: string;
  table: TableDetail;
  column: Column;
}) => {
  const [editing, setEditing] = useState(false);
  const drop = useDropManagedColumn(sourceId, table.id);
  if (column.missingSince || SYSTEM_COLUMNS.includes(column.name)) return null;
  return (
    <>
      <RowActions align="end">
        <EditButton onClick={() => setEditing(true)} />
        <ConfirmButton
          danger
          size="sm"
          icon={faTrash}
          label={`Drop ${column.name}`}
          confirmTitle="Drop this column?"
          confirmText={`Drop ${column.name} and the values in it. Grants keep their reference, but queries and dashboards that use it stop working.`}
          confirmLabel="Drop column"
          onConfirm={() => drop.mutateAsync(column.id)}
        />
      </RowActions>
      {editing && (
        <ManagedColumnDialog
          sourceId={sourceId}
          tableId={table.id}
          column={column}
          otherNames={namesOf(table, column.id)}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
};

/** Which column addresses a managed table's rows, and where a new row's key comes from. */
export const ManagedKeyNote = ({ table }: { table: TableDetail }) => {
  const key = table.columns.find(
    (c) => c.id === table.managed?.primaryKeyColumnId
  );
  if (!table.managed || !key) return null;
  return (
    <p className="z-muted z-managed-note">
      Rows are addressed by <code>{key.name}</code> (
      {strategyLabel(table.managed.keyStrategy).toLowerCase()}).
    </p>
  );
};
