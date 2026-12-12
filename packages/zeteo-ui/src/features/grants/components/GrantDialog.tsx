import { faUser, faUserGroup } from "@fortawesome/free-solid-svg-icons";
import { useReplaceGrant } from "@/features/grants/api/useReplaceGrant";
import { tableLabel, useAllTables } from "@/hooks/tables/useAllTables";
import { useCreateGrant } from "@/features/grants/api/useCreateGrant";
import { useIdentityKeys } from "@/hooks/identity/useIdentityKeys";
import { PeoplePicker } from "@/components/sharing/PeoplePicker";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useAllSources } from "@/hooks/sources/useAllSources";
import { ExistingGrantNotice } from "./ExistingGrantNotice";
import { ErrorNotice } from "@/components/ErrorNotice";
import { useManagedEnabled } from "@/lib/useUiConfig";
import { useTable } from "@/hooks/tables/useTable";
import { RowRuleBuilder } from "./RowRuleBuilder";
import { type Source } from "@/types/sources";
import { type Table } from "@/types/tables";
import { useAuth } from "@tereo-io/react";
import { useState } from "react";
import "./styles.css";
import {
  emptyRule,
  isComplete,
  locate,
  parseRule,
  toRule,
  type Group,
  type RuleColumn,
} from "@/features/grants/utils/rowRuleModel";
import type {
  Grant,
  ReplaceGrant,
  ReplaceRows,
  RowAccess,
} from "@/features/grants/api/types";
import {
  PrincipalCell,
  PrincipalPicker,
  type PrincipalRef,
} from "@/components/principals";
import {
  Alert,
  BorderedSection,
  Button,
  FormGrid,
  Input,
  Modal,
  RadioGroup,
  SearchSelect,
  Switch,
} from "@kosmeo-ui/react";
import {
  ColumnChooser,
  isValidChoice,
  type ChooserColumn,
  type ColumnChoice,
} from "./ColumnChooser";

const NEEDS_SOURCES = "Choosing a table needs the Read sources permission.";
const NO_COLUMN_LIST =
  "Choosing columns needs the Read sources permission, so the table's columns cannot be listed.";

/** A table that can be shared, as the source's own list has it. */
export interface ShareableTable {
  id: string;
  name: string;
  missing: boolean;
}

/** The source a dialog opened from a source's page is fixed to. */
export interface FixedSource {
  id: string;
  /** Its tables, named as the source's page names them. */
  tables: ShareableTable[];
}

/** The person or group being granted, with what a search told of them. */
type Chosen = PrincipalRef & { name?: string | null; email?: string | null };

const toRequest = (
  { allColumns, selected }: ColumnChoice,
  rows: ReplaceRows,
  canWrite: boolean
): ReplaceGrant => ({
  ...(allColumns
    ? { allColumns: true as const }
    : { allColumns: false as const, columnIds: selected }),
  ...rows,
  // A replace replaces the whole grant: a write grant says so every time.
  ...(canWrite && { canWrite: true }),
});

const MAX_RULE_DESCRIPTION = 200;
const ROW_OPTIONS: { value: RowAccess; label: string }[] = [
  { value: "unlimited_default", label: "Doesn't limit rows" },
  { value: "all", label: "All rows (overrides other limits)" },
  { value: "rule", label: "Only rows where…" },
];

interface GrantDialogProps {
  /** Present when changing a grant: its person and table stay. */
  grant?: Grant;
  /** From a source's page: the source is not a choice, only its tables are. */
  source?: FixedSource;
  onClose: () => void;
}

/**
 * The one grant dialog, for the Grants page (the source is chosen) and a
 * source's Shared with tab (the source is fixed). An admin with
 * `zeteo.grants.write` picks from the directory; an upload's owner from
 * the people they may share with.
 */
export const GrantDialog = ({ grant, source, onClose }: GrantDialogProps) => {
  // A grant that already exists can be opened from the notice in its place.
  const [editing, setEditing] = useState(grant);
  return (
    <GrantDialogBody
      key={editing?.id ?? "new"}
      grant={editing}
      source={source}
      onClose={onClose}
      onEditExisting={setEditing}
    />
  );
};

interface BodyProps extends GrantDialogProps {
  onEditExisting: (grant: Grant) => void;
}

const GrantDialogBody = ({
  grant,
  source: fixed,
  onClose,
  onEditExisting,
}: BodyProps) => {
  const { hasPermission } = useAuth();
  const asAdmin = hasPermission("zeteo.grants.write");
  const canReadSources = hasPermission("zeteo.sources.read");
  const create = useCreateGrant();
  const replace = useReplaceGrant(grant?.id ?? "");
  const mutation = grant ? replace : create;

  const fixedTables = (fixed?.tables ?? []).filter((t) => !t.missing);
  const [principal, setPrincipal] = useState<Chosen | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [tableId, setTableId] = useState(
    fixedTables.length === 1 ? fixedTables[0]!.id : ""
  );
  const [choice, setChoice] = useState<ColumnChoice>({
    allColumns: grant?.allColumns ?? true,
    selected: grant?.columns.map((c) => c.id) ?? [],
  });

  const [writes, setWrites] = useState(grant?.canWrite ?? false);

  const rowGrant = grant?.rowAccess === "rule" ? grant : undefined;
  // A rule the builder cannot show is kept as it is, and shown as JSON.
  const [initialRule] = useState(() =>
    rowGrant ? parseRule(rowGrant.rowRule) : null
  );
  const lockedRule = rowGrant && !initialRule ? rowGrant.rowRule : undefined;
  const ownerLocked = !!grant?.ownerGrant;
  const [access, setAccess] = useState<RowAccess>(
    grant?.rowAccess ?? "unlimited_default"
  );
  const [draft, setDraft] = useState<Group>(initialRule ?? emptyRule());
  const [ruleDescription, setRuleDescription] = useState(
    grant?.rowRuleDescription ?? ""
  );
  // A rule an upload source's owner writes may not use identity values
  // (the server refuses them), so only an admin is offered them.
  const identity = useIdentityKeys(asAdmin && access === "rule" && !lockedRule);

  const activeSourceId = grant?.source.id ?? fixed?.id ?? sourceId;
  const activeTableId = grant?.table.id ?? tableId;
  // From a source's page, its tables are given; otherwise they are read.
  const choosing = !grant && !fixed;
  const sources = useAllSources(choosing && canReadSources);
  const tables = useAllTables(
    choosing && canReadSources && sourceId ? sourceId : undefined
  );
  // The source's page could show its tables, so it can list their columns.
  const canListColumns = !!fixed || canReadSources;
  const table = useTable(
    canListColumns && activeTableId ? activeSourceId : undefined,
    canListColumns && activeTableId ? activeTableId : undefined
  );

  // Only a managed table has rows to write. The owner's grant on one is a
  // write grant for good; a grant that already writes keeps its switch.
  const managedOn = useManagedEnabled() === true;
  const managed = managedOn && (!!table.data?.managed || !!grant?.canWrite);
  const writeLocked = ownerLocked;
  // With the switch hidden (managed tables off), a grant keeps what it has.
  const canWrite = managed ? writes : !!grant?.canWrite;

  const liveColumns: ChooserColumn[] = (table.data?.columns ?? [])
    .filter((c) => !c.missingSince)
    .map((c) => ({ id: c.id, name: c.name, missing: false }));
  // What the grant still holds of columns the table lost stays listed.
  const columns: ChooserColumn[] = [
    ...liveColumns,
    ...(grant?.columns ?? []).filter(
      (held) => !liveColumns.some((c) => c.id === held.id)
    ),
  ];

  const ruleColumns: RuleColumn[] = (table.data?.columns ?? [])
    .filter((c) => !c.missingSince)
    .map((c) => ({
      name: c.name,
      type: c.type,
      inGrant: choice.allColumns || choice.selected.includes(c.id),
    }));
  const showsRule = access === "rule";
  const rule =
    lockedRule !== undefined ? lockedRule : toRule(draft, ruleColumns);
  const ruleReady =
    !showsRule ||
    lockedRule !== undefined ||
    (canListColumns && isComplete(draft));
  const rows: ReplaceRows = showsRule
    ? {
        rowAccess: "rule",
        rowRule: rule,
        ...(ruleDescription.trim()
          ? { rowRuleDescription: ruleDescription.trim() }
          : {}),
      }
    : { rowAccess: access };
  const invalidRule =
    mutation.error?.code === "invalid_row_rule" && lockedRule === undefined
      ? locate(draft, mutation.error.path)
      : null;

  const choosePrincipal = (p: Chosen | null) => {
    create.reset();
    setPrincipal(p);
  };
  const chooseSource = (id: string) => {
    create.reset();
    setWrites(false);
    setSourceId(id);
    setTableId("");
    setDraft(emptyRule());
    setChoice((c) => ({ ...c, selected: [] }));
  };
  const chooseTable = (id: string) => {
    create.reset();
    setWrites(false);
    setTableId(id);
    setDraft(emptyRule());
    setChoice((c) => ({ ...c, selected: [] }));
  };

  const ready = grant ? true : !!principal && !!tableId;
  const canSubmit =
    ready && isValidChoice(choice) && ruleReady && !mutation.isPending;

  const submit = () => {
    if (!canSubmit) return;
    // Waits on the request itself: callbacks given to mutate are dropped if
    // the mutation is reset meanwhile, and the dialog would never close.
    const saved = grant
      ? replace.mutateAsync(toRequest(choice, rows, canWrite))
      : principal &&
        create.mutateAsync({
          principalType: principal.type,
          principalId: principal.id,
          tableId: tableId,
          ...toRequest(choice, rows, canWrite),
        });
    if (!saved) return;
    // The mutation's own error state shows a failure.
    saved.then(onClose, () => undefined);
  };

  const selectsFailed = !canReadSources || sources.error?.status === 403;
  const sourceName = (id: string, slug: string) =>
    sources.sources.find((x) => x.id === id)?.name ?? slug;

  const title = fixed
    ? grant
      ? "Change what is shared"
      : "Share a table"
    : grant
      ? "Edit grant"
      : "New grant";
  const submitLabel = fixed
    ? grant
      ? "Save"
      : "Share"
    : grant
      ? "Save grant"
      : "Create grant";

  const who = grant ? (
    <PrincipalCell
      principalType={grant.principalType}
      principalId={grant.principalId}
      status={grant.principalStatus}
    />
  ) : asAdmin ? (
    <PrincipalPicker value={principal} onChange={choosePrincipal} />
  ) : principal ? (
    <p className="z-principal-cell z-grant-table">
      <FontAwesomeIcon
        className="z-principal-icon"
        icon={principal.type === "group" ? faUserGroup : faUser}
      />
      {principal.name ?? principal.id}
      {principal.email && (
        <span className="z-principal-email">{principal.email}</span>
      )}
      <button
        type="button"
        className="z-chip-clear"
        aria-label="Choose someone else"
        onClick={() => choosePrincipal(null)}
      >
        ×
      </button>
    </p>
  ) : (
    <PeoplePicker onPick={choosePrincipal} />
  );

  const tablePart = grant ? (
    <>
      <p className="z-grant-table">
        {fixed ? (
          (fixed.tables.find((t) => t.id === grant.table.id)?.name ??
          grant.table.name)
        ) : (
          <>
            {sourceName(grant.source.id, grant.source.slug)}
            <span className="z-muted"> · </span>
            <span className="z-muted">{grant.table.schemaName}.</span>
            {grant.table.name}
          </>
        )}
      </p>
      {grant.table.missing && (
        <Alert variant="warning">
          The last refresh no longer found this table. The grant is kept.
        </Alert>
      )}
    </>
  ) : fixed ? (
    <SearchSelect<ShareableTable>
      label="Table"
      placeholder="Search tables"
      value={fixedTables.find((t) => t.id === tableId) ?? null}
      options={fixedTables}
      getOptionLabel={(t) => t.name}
      getOptionKey={(t) => t.id}
      longDropDown
      onSelect={(t) => chooseTable(t.id)}
    />
  ) : selectsFailed ? (
    <Alert variant="warning">{NEEDS_SOURCES}</Alert>
  ) : (
    <>
      <ErrorNotice error={sources.error} />
      <FormGrid columns={2}>
        <SearchSelect<Source>
          label="Source"
          placeholder="Search sources"
          value={sources.sources.find((x) => x.id === sourceId) ?? null}
          options={sources.sources.filter((x) => !x.archivedAt)}
          getOptionLabel={(x) => x.name}
          getOptionKey={(x) => x.id}
          disabled={sources.isLoading}
          onSelect={(x) => chooseSource(x.id)}
        />
        <SearchSelect<Table>
          label="Table"
          placeholder={sourceId ? "Search tables" : "Choose a source first"}
          value={tables.tables.find((t) => t.id === tableId) ?? null}
          options={tables.tables.filter((t) => !t.missingSince)}
          getOptionLabel={(t) => tableLabel(t)}
          getOptionKey={(t) => t.id}
          disabled={!sourceId || tables.isLoading}
          longDropDown
          onSelect={(t) => chooseTable(t.id)}
        />
      </FormGrid>
      <ErrorNotice error={tables.error} />
    </>
  );

  const hasTable = !!(grant || tableId);
  const chooseFirst = fixed
    ? "Select a table first."
    : "Select a source and table first.";

  return (
    <Modal
      show
      size="full"
      title={title}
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
          key="submit"
          fullWidth={false}
          isLoading={mutation.isPending}
          disabled={!canSubmit}
          onClick={submit}
        >
          {submitLabel}
        </Button>,
      ]}
    >
      <div className="z-grant-form z-grant-split">
        <div className="z-grant-pane">
          <BorderedSection title="Who" as="h2">
            {who}
          </BorderedSection>
          <BorderedSection title="Table" as="h2">
            {tablePart}
          </BorderedSection>
          {hasTable ? (
            <BorderedSection
              title="Columns"
              as="h2"
              actions={
                <Switch
                  size="sm"
                  label="All columns"
                  checked={choice.allColumns}
                  disabled={canWrite}
                  onChange={(e) =>
                    setChoice({ ...choice, allColumns: e.target.checked })
                  }
                />
              }
            >
              {choice.allColumns ? (
                <p className="z-muted z-grant-note">
                  {canWrite
                    ? "Writing rows needs every column, including columns added later."
                    : "Every column of the table, including columns added later."}
                </p>
              ) : (
                <ColumnChooser
                  showMode={false}
                  value={choice}
                  onChange={setChoice}
                  columns={columns}
                  loading={table.isLoading}
                  unavailable={
                    !canListColumns
                      ? NO_COLUMN_LIST
                      : table.error
                        ? table.error.message
                        : undefined
                  }
                />
              )}
            </BorderedSection>
          ) : (
            <div className="z-grant-waiting" aria-disabled="true">
              <BorderedSection title="Columns" as="h2">
                <p className="z-muted z-grant-note">{chooseFirst}</p>
              </BorderedSection>
            </div>
          )}
          {managed && (
            <BorderedSection
              title="Writing"
              as="h2"
              actions={
                <Switch
                  size="sm"
                  label="Can write rows"
                  checked={canWrite}
                  disabled={writeLocked}
                  onChange={(e) => {
                    mutation.reset();
                    setWrites(e.target.checked);
                    // Writing rows needs every column.
                    if (e.target.checked) {
                      setChoice({ ...choice, allColumns: true });
                    }
                  }}
                />
              }
            >
              <p className="z-muted z-grant-note">
                {writeLocked
                  ? "The owner can always write this table's rows."
                  : canWrite
                    ? "They can insert, change and delete rows through the API, within the rows this grant reaches."
                    : "Off: they can only read and query this table."}
              </p>
            </BorderedSection>
          )}
        </div>
        {hasTable ? (
          <div className="z-grant-pane">
            <BorderedSection title="Rows" as="h2">
              <div className="z-rule-section">
                <RadioGroup<RowAccess>
                  name="grant-rows"
                  value={access}
                  disabled={ownerLocked}
                  onChange={(v) => {
                    mutation.reset();
                    setAccess(v);
                  }}
                  options={ROW_OPTIONS}
                />
                {showsRule &&
                  (lockedRule !== undefined || ownerLocked ? (
                    <pre className="z-rule-readonly" aria-label="Row rule">
                      {JSON.stringify(grant?.rowRule, null, 2)}
                    </pre>
                  ) : !canListColumns ? (
                    <Alert variant="warning">{NO_COLUMN_LIST}</Alert>
                  ) : (
                    <RowRuleBuilder
                      columns={ruleColumns}
                      identityKeys={asAdmin ? identity.keys : []}
                      identityError={asAdmin && !!identity.error}
                      value={draft}
                      onChange={(g) => {
                        mutation.reset();
                        setDraft(g);
                      }}
                      invalidId={invalidRule}
                      invalidMessage={
                        invalidRule ? mutation.error?.message : undefined
                      }
                    />
                  ))}
                {showsRule && !ownerLocked && !asAdmin && (
                  <p className="z-muted z-grant-note">
                    As the source's owner, you limit rows by values in the
                    table. Only an admin can limit rows by people's identity
                    values ("is one of my …").
                  </p>
                )}
                {showsRule && !ownerLocked && (
                  <Input
                    label="Describe this limit for people who have it"
                    value={ruleDescription}
                    maxLength={MAX_RULE_DESCRIPTION}
                    onChange={(e) => setRuleDescription(e.target.value)}
                  />
                )}
                {showsRule && grant && grant.rowRuleProblems.length > 0 && (
                  <Alert variant="warning">
                    {grant.rowRuleProblems.join(" ")}
                  </Alert>
                )}
              </div>
            </BorderedSection>
          </div>
        ) : (
          <div className="z-grant-pane z-grant-waiting" aria-disabled="true">
            <BorderedSection title="Rows" as="h2">
              <p className="z-muted z-grant-note">{chooseFirst}</p>
            </BorderedSection>
          </div>
        )}
        <div className="z-grant-span">
          {!grant && mutation.error?.code === "grant_exists" && principal ? (
            <ExistingGrantNotice
              principal={principal}
              sourceId={activeSourceId}
              tableId={tableId}
              error={mutation.error}
              onEdit={onEditExisting}
            />
          ) : invalidRule ? null : (
            <ErrorNotice error={mutation.error} />
          )}
        </div>
      </div>
    </Modal>
  );
};
