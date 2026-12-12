import { faRotateLeft, faTrash } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { ManagedType } from "@/types/tables";
import "./managed.css";
import {
  MANAGED_TYPES,
  defaultKindsOf,
  retyped,
  type ColumnDraft,
  type ColumnProblems,
  type DefaultKind,
} from "@/features/sources/tables/utils/managedDesign";
import {
  Button,
  Input,
  SearchSelect,
  Switch,
  TextArea,
} from "@kosmeo-ui/react";

interface Choice<T extends string> {
  id: T;
  label: string;
}

const KIND_LABELS: Record<DefaultKind, string> = {
  none: "No default",
  value: "A fixed value",
  now: "The time of the insert",
  uuid: "A generated UUID",
};

const BOOLEANS: Choice<string>[] = [
  { id: "true", label: "True" },
  { id: "false", label: "False" },
];

interface Props {
  draft: ColumnDraft;
  problems: ColumnProblems;
  onChange: (draft: ColumnDraft) => void;
  /** Said under the type, for a column that already holds rows. */
  typeNote?: string;
}

/** One column of a managed table: its name, type, rules, default and allowed values. */
export const ManagedColumnForm = ({
  draft,
  problems,
  onChange,
  typeNote,
}: Props) => {
  const set = (patch: Partial<ColumnDraft>) => onChange({ ...draft, ...patch });
  const kinds: Choice<DefaultKind>[] = defaultKindsOf(draft.type).map((id) => ({
    id,
    label: KIND_LABELS[id],
  }));
  return (
    <div className="z-managed-column">
      <div className="z-managed-column-row">
        <Input
          label="Name"
          value={draft.name}
          maxLength={63}
          error={problems.name}
          onChange={(e) => set({ name: e.target.value })}
        />
        <SearchSelect<Choice<ManagedType>>
          label="Type"
          value={MANAGED_TYPES.find((t) => t.id === draft.type) ?? null}
          options={MANAGED_TYPES}
          getOptionLabel={(t) => t.label}
          getOptionKey={(t) => t.id}
          onSelect={(t) => onChange(retyped(draft, t.id))}
        />
      </div>
      {typeNote && <p className="z-muted z-managed-note">{typeNote}</p>}
      <div className="z-managed-switches">
        <Switch
          size="sm"
          label="Can be empty"
          checked={draft.nullable}
          onChange={(e) => set({ nullable: e.target.checked })}
        />
        <Switch
          size="sm"
          label="Unique"
          checked={draft.unique}
          onChange={(e) => set({ unique: e.target.checked })}
        />
      </div>
      <div className="z-managed-column-row">
        <SearchSelect<Choice<DefaultKind>>
          label="Default"
          value={kinds.find((k) => k.id === draft.defaultKind) ?? null}
          options={kinds}
          getOptionLabel={(k) => k.label}
          getOptionKey={(k) => k.id}
          onSelect={(k) => set({ defaultKind: k.id })}
        />
        {draft.defaultKind === "value" &&
          (draft.type === "boolean" ? (
            <SearchSelect<Choice<string>>
              label="Default value"
              value={BOOLEANS.find((b) => b.id === draft.defaultValue) ?? null}
              options={BOOLEANS}
              getOptionLabel={(b) => b.label}
              getOptionKey={(b) => b.id}
              onSelect={(b) => set({ defaultValue: b.id })}
            />
          ) : (
            <Input
              label="Default value"
              value={draft.defaultValue}
              error={problems.default}
              onChange={(e) => set({ defaultValue: e.target.value })}
            />
          ))}
      </div>
      {draft.defaultKind === "value" &&
        draft.type === "boolean" &&
        problems.default && <p role="alert">{problems.default}</p>}
      {draft.type === "text" && draft.enumKept.length > 0 && (
        <div
          className="z-managed-kept"
          role="group"
          aria-label="Current values"
        >
          {draft.enumKept.map((entry, i) => (
            <div key={entry.value} className="z-managed-kept-row">
              <Input
                aria-label={`Rename ${entry.value} to`}
                value={entry.rename}
                disabled={entry.removed}
                maxLength={200}
                onChange={(e) =>
                  set({
                    enumKept: draft.enumKept.map((x, j) =>
                      j === i ? { ...x, rename: e.target.value } : x
                    ),
                  })
                }
              />
              <Button
                size="sm"
                variant={entry.removed ? "secondary" : "danger"}
                fullWidth={false}
                aria-label={`${entry.removed ? "Keep" : "Stop allowing"} ${entry.value}`}
                title={entry.removed ? "Keep" : "Stop allowing"}
                onClick={() =>
                  set({
                    enumKept: draft.enumKept.map((x, j) =>
                      j === i ? { ...x, removed: !x.removed } : x
                    ),
                  })
                }
              >
                <FontAwesomeIcon
                  icon={entry.removed ? faRotateLeft : faTrash}
                />
              </Button>
            </div>
          ))}
        </div>
      )}
      {draft.type === "text" && (
        <TextArea
          label={
            draft.enumKept.length > 0
              ? "Add allowed values"
              : "Allowed values (optional)"
          }
          rows={3}
          value={draft.enumText}
          onChange={(e) => set({ enumText: e.target.value })}
        />
      )}
      {problems.enum && <p role="alert">{problems.enum}</p>}
      {draft.type === "text" && (
        <p className="z-muted z-managed-note">
          One value per line. When there are any, only these are accepted.
        </p>
      )}
    </div>
  );
};
