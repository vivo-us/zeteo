import { ManagedErrorNotice } from "./ManagedErrorNotice";
import { ManagedColumnForm } from "./ManagedColumnForm";
import { Button, Modal } from "@kosmeo-ui/react";
import type { Column } from "@/types/tables";
import { useState } from "react";
import {
  changeOf,
  columnProblems,
  fromColumn,
  newDraft,
  toDefinition,
} from "@/features/sources/tables/utils/managedDesign";
import {
  useAddManagedColumn,
  useChangeManagedColumn,
} from "@/features/sources/tables/api/managed";

interface Props {
  sourceId: string;
  tableId: string;
  /** The column being changed; none to add one. */
  column?: Column;
  /** The table's other column names, which a name cannot repeat. */
  otherNames: string[];
  onClose: () => void;
}

/** Adds a column to a managed table, or changes one: rename, retype, rules, default, allowed values. */
export const ManagedColumnDialog = ({
  sourceId,
  tableId,
  column,
  otherNames,
  onClose,
}: Props) => {
  const add = useAddManagedColumn(sourceId, tableId);
  const edit = useChangeManagedColumn(sourceId, tableId);
  const mutation = column ? edit : add;
  const [was] = useState(() => (column ? fromColumn(column) : newDraft("new")));
  const [draft, setDraft] = useState(was);
  const [tried, setTried] = useState(false);

  const found = columnProblems(draft);
  if (!found.name && otherNames.includes(draft.name.trim())) {
    found.name = "Another column has this name.";
  }
  const change = column ? changeOf(was, draft) : null;
  const nothing = change !== null && Object.keys(change).length === 0;
  const retyping = change?.type !== undefined;

  const submit = () => {
    setTried(true);
    if (Object.keys(found).length > 0 || mutation.isPending || nothing) return;
    const done = column
      ? edit.mutateAsync({ columnId: column.id, change: change! })
      : add.mutateAsync(toDefinition(draft));
    // A failure shows in the dialog; success closes it.
    done.then(onClose, () => undefined);
  };

  return (
    <Modal
      show
      title={column ? `Change ${column.name}` : "Add a column"}
      onClose={onClose}
      dismissible={!mutation.isPending}
      footerButtons={[
        <Button
          key="cancel"
          variant="secondary"
          fullWidth={false}
          disabled={mutation.isPending}
          onClick={onClose}
        >
          Cancel
        </Button>,
        <Button
          key="save"
          fullWidth={false}
          isLoading={mutation.isPending}
          disabled={mutation.isPending || nothing}
          onClick={submit}
        >
          {column ? "Save column" : "Add column"}
        </Button>,
      ]}
    >
      <ManagedErrorNotice error={mutation.error} />
      <ManagedColumnForm
        draft={draft}
        problems={tried ? found : {}}
        onChange={setDraft}
        typeNote={
          retyping
            ? "The table's rows are converted to the new type. If a value does not fit, nothing changes. Saved queries and dashboards that use this column may stop working."
            : undefined
        }
      />
      {column && (
        <p className="z-muted z-managed-note">
          Changing a line of the allowed values renames that value in every row
          that holds it. Removing one is refused while rows still use it.
        </p>
      )}
    </Modal>
  );
};
