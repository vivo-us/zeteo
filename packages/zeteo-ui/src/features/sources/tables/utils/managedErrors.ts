import type { ApiError } from "@/lib/api";

const text = (v: unknown): string | undefined =>
  typeof v === "string" ? v : undefined;
const count = (v: unknown): string =>
  typeof v === "number" ? v.toLocaleString() : "some";
const rows = (n: unknown) => (n === 1 ? "row" : "rows");

/**
 * What a managed table's schema errors say, by their code, in the words of the
 * screen; undefined for a code the generic notice already words well.
 */
export const managedErrorText = (error: ApiError): string | undefined => {
  const d = error.details ?? {};
  switch (error.code) {
    case "name_taken":
      return "This source already has a table or column with that name.";
    case "managed_tables_not_configured":
      return "Managed tables are not turned on for this Zeteo.";
    case "not_a_managed_table":
      return "This is not a managed table.";
    case "read_only_column":
      return "A system column cannot be written or changed.";
    case "column_needs_default":
      return "The table already has rows, so a required column needs a default value for them.";
    case "constraint_invalid":
      return `${count(d.count)} ${rows(d.count)} break the ${text(d.constraint) ?? "new"} constraint${text(d.column) ? ` on ${text(d.column)}` : ""}. Fix or remove them first.`;
    case "enum_value_in_use":
      return `${count(d.count)} ${rows(d.count)} still hold the value "${text(d.value) ?? ""}"${text(d.column) ? ` in ${text(d.column)}` : ""}. Rename the value instead, or change those rows.`;
    case "primary_key_invalid":
      return "That column cannot be the key: it must be required and unique across every row.";
    case "primary_key_referenced":
      return "A foreign key points at the key. Remove that relation first.";
    case "column_referenced":
      return "A foreign key uses this column. Remove that relation first.";
    case "table_referenced":
      return "Another managed table has a foreign key to this one. Remove that relation first.";
    case "primary_key_immutable":
      return "A row's key never changes.";
    case "upload_source_busy":
      return `The source is busy with another change.${error.retryAfter !== undefined ? ` Try again in ${error.retryAfter} seconds.` : " Try again shortly."}`;
    case "cast_failed":
      return `${count(d.count)} ${rows(d.count)} hold a value that does not fit the new type${text(d.column) ? ` in ${text(d.column)}` : ""}. Nothing changed.`;
    default:
      return undefined;
  }
};
