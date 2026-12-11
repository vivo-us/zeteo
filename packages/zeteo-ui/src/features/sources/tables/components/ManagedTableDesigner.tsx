import { useCreateManagedTable } from "@/features/sources/tables/api/managed";
import { Button, Input, SearchSelect, Spinner } from "@kosmeo-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { isUploadType, sourceHref } from "@/utils/sourceLabels";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { ManagedErrorNotice } from "./ManagedErrorNotice";
import { ManagedColumnForm } from "./ManagedColumnForm";
import { useSource } from "@/hooks/sources/useSource";
import { PageHeader } from "@/components/PageHeader";
import { BorderedSection } from "@kosmeo-ui/react";
import { useUuidParam } from "@/lib/useUuidParam";
import type { KeyStrategy } from "@/types/tables";
import { NotFound } from "@/components/NotFound";
import type { Source } from "@/types/sources";
import { useNavigate } from "react-router";
import { useState } from "react";
import "./managed.css";
import {
  KEY_TYPES,
  defaultStrategy,
  hasProblems,
  newDraft,
  strategiesOf,
  strategyLabel,
  tableProblems,
  toDefinition,
  type ColumnDraft,
} from "@/features/sources/tables/utils/managedDesign";

const FORM_ID = "z-managed-table-form";
const MAX_DESCRIPTION = 1000;

interface KeyChoice {
  /** The column's draft key; `id` for the system column. */
  id: string;
  label: string;
}
const SYSTEM_KEY: KeyChoice = { id: "id", label: "id (a number Zeteo counts)" };

/** Where a managed table is defined: its name, columns and the key that addresses its rows. */
export const ManagedTableDesigner = ({ source }: { source: Source }) => {
  const navigate = useNavigate();
  const create = useCreateManagedTable(source.id);
  const back = `${sourceHref(source.id)}/tables`;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [columns, setColumns] = useState<ColumnDraft[]>([newDraft("c1")]);
  const [counter, setCounter] = useState(2);
  // The draft key of the key column; null: the system column `id`.
  const [primaryKey, setPrimaryKey] = useState<string | null>(null);
  const [strategy, setStrategy] = useState<KeyStrategy>("identity");
  // Problems show after the first try to create, so an empty form is not red.
  const [tried, setTried] = useState(false);

  const keyColumn = columns.find((c) => c.key === primaryKey);
  const problems = tableProblems(name, columns, primaryKey, strategy);
  const keyChoices: KeyChoice[] = [
    SYSTEM_KEY,
    ...columns
      .filter((c) => KEY_TYPES.includes(c.type) && c.name.trim() !== "")
      .map((c) => ({ id: c.key, label: c.name.trim() })),
  ];

  const change = (next: ColumnDraft) => {
    setColumns((all) => all.map((c) => (c.key === next.key ? next : c)));
    // A key whose type changed keeps a strategy only if the new type takes it.
    if (
      next.key === primaryKey &&
      !strategiesOf(next.type).includes(strategy)
    ) {
      setStrategy(defaultStrategy(next.type));
    }
  };
  const add = () => {
    setColumns((all) => [...all, newDraft(`c${counter}`)]);
    setCounter((n) => n + 1);
  };
  const remove = (key: string) => {
    setColumns((all) => all.filter((c) => c.key !== key));
    if (key === primaryKey) {
      setPrimaryKey(null);
      setStrategy("identity");
    }
  };
  const chooseKey = (choice: KeyChoice) => {
    if (choice.id === "id") {
      setPrimaryKey(null);
      setStrategy("identity");
      return;
    }
    const column = columns.find((c) => c.key === choice.id);
    setPrimaryKey(choice.id);
    if (column) setStrategy(defaultStrategy(column.type));
  };

  const submit = () => {
    setTried(true);
    if (hasProblems(problems) || create.isPending) return;
    create.mutate(
      {
        name: name.trim(),
        ...(description.trim() && { description: description.trim() }),
        ...(keyColumn && {
          primaryKey: keyColumn.name.trim(),
          keyStrategy: strategy,
        }),
        columns: columns.map(toDefinition),
      },
      { onSuccess: (t) => navigate(`${sourceHref(source.id)}/tables/${t.id}`) }
    );
  };

  return (
    <div className="z-fs-form-page">
      <PageHeader
        title="New table"
        divider={false}
        actions={
          <div className="z-header-actions">
            <Button
              size="sm"
              variant="secondary"
              fullWidth={false}
              onClick={() => navigate(back)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              type="submit"
              form={FORM_ID}
              fullWidth={false}
              isLoading={create.isPending}
              disabled={create.isPending}
            >
              Create table
            </Button>
          </div>
        }
      />
      <form
        id={FORM_ID}
        className="z-fs-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <ManagedErrorNotice error={create.error} />
        <BorderedSection title="About" as="h2">
          <div className="z-managed-about">
            <Input
              label="Name"
              value={name}
              maxLength={63}
              error={tried ? problems.name : undefined}
              helperText="How queries name the table: a lowercase letter, then lowercase letters, digits or _ (at most 63)."
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              label="Description"
              value={description}
              maxLength={MAX_DESCRIPTION}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </BorderedSection>

        <BorderedSection title="Columns" as="h2">
          <p className="z-muted z-managed-note">
            Every table also has the system columns id, version, created_at and
            updated_at, which Zeteo keeps.
          </p>
          <div className="z-managed-columns">
            {columns.map((c, i) => (
              <div
                key={c.key}
                className="z-managed-column-card"
                role="group"
                aria-label={`Column ${i + 1}`}
              >
                <div className="z-managed-column-head">
                  <strong>Column {i + 1}</strong>
                  {columns.length > 1 && (
                    <Button
                      size="sm"
                      variant="danger"
                      fullWidth={false}
                      title="Remove column"
                      aria-label={`Remove column ${i + 1}`}
                      onClick={() => remove(c.key)}
                    >
                      <FontAwesomeIcon icon={faTrash} />
                    </Button>
                  )}
                </div>
                <ManagedColumnForm
                  draft={c}
                  problems={tried ? (problems.columns[c.key] ?? {}) : {}}
                  onChange={change}
                />
              </div>
            ))}
          </div>
          <Button size="sm" variant="secondary" fullWidth={false} onClick={add}>
            Add column
          </Button>
        </BorderedSection>

        <BorderedSection title="Key" as="h2">
          <div className="z-managed-key">
            <p className="z-muted z-managed-note">
              Rows are addressed by this column, and it never changes after a
              row is written.
            </p>
            <SearchSelect<KeyChoice>
              label="Primary key"
              value={
                keyChoices.find((k) => k.id === (primaryKey ?? "id")) ?? null
              }
              options={keyChoices}
              getOptionLabel={(k) => k.label}
              getOptionKey={(k) => k.id}
              onSelect={chooseKey}
            />
            {keyColumn && (
              <SearchSelect<{ id: KeyStrategy; label: string }>
                label="Where a new row's key comes from"
                value={{ id: strategy, label: strategyLabel(strategy) }}
                options={strategiesOf(keyColumn.type).map((id) => ({
                  id,
                  label: strategyLabel(id),
                }))}
                getOptionLabel={(s) => s.label}
                getOptionKey={(s) => s.id}
                onSelect={(s) => setStrategy(s.id)}
              />
            )}
            {tried && problems.primaryKey && (
              <p role="alert">{problems.primaryKey}</p>
            )}
            {tried && problems.keyStrategy && (
              <p role="alert">{problems.keyStrategy}</p>
            )}
          </div>
        </BorderedSection>
      </form>
    </div>
  );
};

/** The designer's route: an upload source's page of its own. */
export const ManagedTableNewPage = () => {
  const id = useUuidParam("sourceId");
  const { data, isLoading } = useSource(id ?? "");
  if (!id) return <NotFound />;
  if (isLoading) return <Spinner size="lg" />;
  if (!data || !isUploadType(data.type)) return <NotFound />;
  return <ManagedTableDesigner source={data} />;
};
