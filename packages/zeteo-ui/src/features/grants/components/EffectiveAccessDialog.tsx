import { Alert, Button, Modal, SearchSelect, Spinner } from "@kosmeo-ui/react";
import { tableLabel, useAllTables } from "@/hooks/tables/useAllTables";
import { useIdentityKeys } from "@/hooks/identity/useIdentityKeys";
import type { Grant } from "@/features/grants/api/types";
import { ErrorNotice } from "@/components/ErrorNotice";
import { useState } from "react";
import "./styles.css";
import {
  useEffectiveAccess,
  type EffectiveWarning,
} from "@/features/grants/api/useEffectiveAccess";
import {
  PrincipalCell,
  PrincipalPicker,
  usePrincipalNames,
  type PrincipalRef,
} from "@/components/principals";

const ROWS = {
  all: "Every row",
  limited: "Only some rows",
  none: "No rows",
} as const;

const Warning = ({
  warning,
  grants,
  sourceId,
}: {
  warning: EffectiveWarning;
  grants: {
    grantId: string;
    principalType: "user" | "group";
    principalId: string;
  }[];
  sourceId: string;
}) => {
  const keys = useIdentityKeys(warning.code === "missing_identity_value");
  const tables = useAllTables(
    warning.code === "merged_members_limited" ? sourceId : undefined
  );
  const grant =
    warning.code === "all_rows_overrides"
      ? grants.find((g) => g.grantId === warning.grantId)
      : undefined;
  const ref: PrincipalRef[] = grant
    ? [{ type: grant.principalType, id: grant.principalId }]
    : [];
  const { get } = usePrincipalNames(ref);

  switch (warning.code) {
    case "all_rows_overrides": {
      const who = grant
        ? (get(ref[0])?.name ?? grant.principalId)
        : "another principal";
      return `The grant to ${who} is All rows, so this user sees every row.`;
    }
    case "missing_identity_value": {
      const label =
        keys.keys.find((k) => k.name === warning.key)?.label ?? warning.key;
      return `This user has no ${label}, so rules using it show them nothing.`;
    }
    case "merged_members_limited": {
      const members = warning.memberTableIds
        .map((id) => tables.labelFor(id))
        .join(", ");
      return `This user's access to ${members} is limited differently from this merged table.`;
    }
    case "org_scoped_rule_inactive": {
      const group = warning.groupName ?? warning.groupId;
      const organization = warning.organizationName ?? warning.organizationId;
      return `A rule on ${group} applies only when signed in to ${organization}; under this sign-in this user isn't limited by it.`;
    }
    case "row_rule_unavailable":
      switch (warning.reason) {
        case "too_many_values":
          return "This user's rule resolves to too many values (or too many people report to them); queries on this table are refused.";
        case "hierarchy_unavailable":
          return "Reporting lines couldn't be read from Tereo; queries using them are refused until it answers.";
        default:
          return "A rule names a column that no longer exists; queries on this table are refused.";
      }
  }
};

/** What one person gets of the grant's table: columns, rows, the contributing grants and what to watch for. */
export const EffectiveAccessDialog = ({
  grant,
  onClose,
}: {
  grant: Grant;
  onClose: () => void;
}) => {
  const [person, setPerson] = useState<PrincipalRef | null>(
    grant.principalType === "user"
      ? { type: "user", id: grant.principalId }
      : null
  );
  // The organization the user is taken to be signed in to; "" for none.
  const [organization, setOrganization] = useState("");
  const access = useEffectiveAccess(
    person?.id,
    grant.table.id,
    organization || undefined
  );
  const data = access.data;
  // The organizations to pick from: those of the user's groups, which every
  // answer lists alike; the answer for no organization is the one asked first.
  const unsigned = useEffectiveAccess(person?.id, grant.table.id);
  const organizations = unsigned.data?.organizations ?? [];
  const signIns = ["", ...organizations.map((o) => o.id)];
  const signInLabel = (id: string) =>
    id === ""
      ? "No organization"
      : (organizations.find((o) => o.id === id)?.name ?? id);

  return (
    <Modal
      show
      title={`Effective access to ${tableLabel(grant.table)}`}
      onClose={onClose}
      footerButtons={[
        <Button
          key="close"
          variant="secondary"
          fullWidth={false}
          onClick={onClose}
        >
          Close
        </Button>,
      ]}
    >
      <div className="z-effective">
        <PrincipalPicker
          value={person}
          types={["user"]}
          onChange={(p) => {
            setPerson(p);
            setOrganization("");
          }}
        />
        {person && (
          <SearchSelect<string>
            label="Signed in to"
            value={organization}
            options={signIns}
            getOptionLabel={signInLabel}
            getOptionKey={(id) => id || "none"}
            onSelect={(id) => setOrganization(id)}
          />
        )}
        {person && access.isLoading && <Spinner size="sm" />}
        <ErrorNotice error={access.error} />
        {data && (
          <>
            <dl className="z-effective-facts">
              <dt>Columns</dt>
              <dd>
                {data.columns === "all"
                  ? "All columns"
                  : data.columns.length === 0
                    ? "None"
                    : data.columns.join(", ")}
              </dd>
              <dt>Rows</dt>
              <dd>
                {ROWS[data.rows]}
                {data.ruleSummary && (
                  <span className="z-muted"> — {data.ruleSummary}</span>
                )}
              </dd>
            </dl>
            <div>
              <h4>Grants that apply</h4>
              {data.grants.length === 0 ? (
                <p className="z-muted">No grant gives this person the table.</p>
              ) : (
                <ul className="z-effective-grants">
                  {data.grants.map((g) => (
                    <li key={g.grantId}>
                      <PrincipalCell
                        principalType={g.principalType}
                        principalId={g.principalId}
                        status="active"
                      />{" "}
                      <span className="z-muted">
                        {g.rowAccess === "all"
                          ? "All rows"
                          : g.rowAccess === "rule"
                            ? "Row rule"
                            : "No row limit set"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {data.warnings.map((w, i) => (
              <Alert key={i} variant="warning">
                <Warning
                  warning={w}
                  grants={data.grants}
                  sourceId={grant.source.id}
                />
              </Alert>
            ))}
          </>
        )}
      </div>
    </Modal>
  );
};
