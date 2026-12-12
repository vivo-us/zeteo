// The checks a managed table's designer makes before asking zeteo, mirroring
// packages/zeteo/src/managed/schema.ts. zeteo stays the authority: these only
// save a round trip, and its errors are shown as they come.
import { nameProblem } from "@/utils/queryName";
import type {
  Column,
  ColumnDefault,
  KeyStrategy,
  ManagedType,
} from "@/types/tables";

export const SYSTEM_COLUMNS = ["id", "version", "created_at", "updated_at"];
export const MAX_ENUM_VALUES = 500;
export const MAX_ENUM_VALUE_LENGTH = 200;

export const MANAGED_TYPES: { id: ManagedType; label: string }[] = [
  { id: "text", label: "Text" },
  { id: "number", label: "Number" },
  { id: "boolean", label: "True/false" },
  { id: "date", label: "Date" },
  { id: "timestamp", label: "Date and time" },
  { id: "uuid", label: "UUID" },
];

export const typeLabel = (type: string): string =>
  MANAGED_TYPES.find((t) => t.id === type)?.label ?? type;

/** The types a primary key may be. */
export const KEY_TYPES: ManagedType[] = ["text", "number", "uuid"];

export type DefaultKind = "none" | "value" | "now" | "uuid";

/** An allowed value a column already has, while its dialog is open. */
export interface EnumEntry {
  value: string;
  /** What it is called after the change; the same as `value` for no rename. */
  rename: string;
  removed: boolean;
}

/** A column as the designer holds it while it is being edited. */
export interface ColumnDraft {
  /** Stable while editing, since the name may change. */
  key: string;
  name: string;
  type: ManagedType;
  nullable: boolean;
  unique: boolean;
  defaultKind: DefaultKind;
  /** The literal of a `value` default; `true` or `false` for a true/false column. */
  defaultValue: string;
  /** New allowed values, one per line; for a new column, all of them. */
  enumText: string;
  /** The values the column already has (changing a column only). */
  enumKept: EnumEntry[];
  description: string;
}

export const newDraft = (key: string): ColumnDraft => ({
  key,
  name: "",
  type: "text",
  nullable: true,
  unique: false,
  defaultKind: "none",
  defaultValue: "",
  enumText: "",
  enumKept: [],
  description: "",
});

/** The kinds of default a type takes. */
export const defaultKindsOf = (type: ManagedType): DefaultKind[] =>
  type === "date" || type === "timestamp"
    ? ["none", "value", "now"]
    : type === "uuid"
      ? ["none", "value", "uuid"]
      : ["none", "value"];

/** A draft with a new type: what no longer fits it is cleared. */
export const retyped = (
  draft: ColumnDraft,
  type: ManagedType
): ColumnDraft => ({
  ...draft,
  type,
  defaultKind: defaultKindsOf(type).includes(draft.defaultKind)
    ? draft.defaultKind
    : "none",
  defaultValue: type === draft.type ? draft.defaultValue : "",
  enumText: type === "text" ? draft.enumText : "",
  enumKept: type === "text" ? draft.enumKept : [],
});

export const enumValuesOf = (text: string): string[] =>
  text
    .split("\n")
    .map((v) => v.trim())
    .filter((v) => v !== "");

/** The values the column allows once the draft is saved: kept ones under their new names, then added ones. */
export const allowedValues = (d: ColumnDraft): string[] => [
  ...d.enumKept.filter((e) => !e.removed).map((e) => e.rename.trim()),
  ...enumValuesOf(d.enumText),
];

export interface ColumnProblems {
  name?: string;
  enum?: string;
  default?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Why a column cannot be defined as drafted, by field; empty when it can. */
export const columnProblems = (d: ColumnDraft): ColumnProblems => {
  const out: ColumnProblems = {};
  const name = d.name.trim();
  if (SYSTEM_COLUMNS.includes(name)) {
    out.name = `${name} is a system column and cannot be defined.`;
  } else if (name.includes("__load_")) {
    out.name = "A name cannot contain __load_.";
  } else {
    const problem = nameProblem(name);
    if (problem) out.name = problem;
  }

  const values = allowedValues(d);
  if (values.length > 0) {
    if (d.type !== "text") {
      out.enum = "Only a text column can limit its values.";
    } else if (values.length > MAX_ENUM_VALUES) {
      out.enum = `At most ${MAX_ENUM_VALUES} values.`;
    } else if (values.some((v) => v === "")) {
      out.enum = "A value cannot be empty.";
    } else if (values.some((v) => v.length > MAX_ENUM_VALUE_LENGTH)) {
      out.enum = `A value is at most ${MAX_ENUM_VALUE_LENGTH} characters.`;
    } else if (new Set(values).size !== values.length) {
      out.enum = "A value is listed twice.";
    }
  }

  if (d.defaultKind === "value") {
    const v = d.defaultValue.trim();
    if (d.type === "number") {
      if (v === "" || !Number.isFinite(Number(v))) {
        out.default = "The default must be a number.";
      }
    } else if (d.type === "boolean") {
      if (v !== "true" && v !== "false") {
        out.default = "Choose true or false.";
      }
    } else if (d.type === "date") {
      if (!DATE.test(v) || Number.isNaN(Date.parse(v))) {
        out.default = "A date as YYYY-MM-DD.";
      }
    } else if (d.type === "timestamp") {
      if (v === "" || Number.isNaN(Date.parse(v))) {
        out.default = "A date and time such as 2026-01-31T09:00:00Z.";
      }
    } else if (d.defaultValue === "") {
      out.default = "Enter the default value.";
    }
    if (
      !out.default &&
      values.length > 0 &&
      !out.enum &&
      d.type === "text" &&
      !values.includes(d.defaultValue)
    ) {
      out.default = "The default must be one of the allowed values.";
    }
  }
  return out;
};

/** The default zeteo is sent; null when the column has none. */
export const defaultOf = (d: ColumnDraft): ColumnDefault | null => {
  if (d.defaultKind === "now") return { now: true };
  if (d.defaultKind === "uuid") return { uuid: true };
  if (d.defaultKind !== "value") return null;
  if (d.type === "number") return { value: Number(d.defaultValue.trim()) };
  if (d.type === "boolean") return { value: d.defaultValue.trim() === "true" };
  if (d.type === "date" || d.type === "timestamp") {
    return { value: d.defaultValue.trim() };
  }
  return { value: d.defaultValue };
};

/** A column of a table's definition, as `POST .../tables` and `.../columns` take it. */
export const toDefinition = (d: ColumnDraft) => {
  const def = defaultOf(d);
  const values = allowedValues(d);
  const description = d.description.trim();
  return {
    name: d.name.trim(),
    type: d.type,
    nullable: d.nullable,
    unique: d.unique,
    ...(def && { default: def }),
    ...(values.length > 0 && { enum: values }),
    ...(description && { description }),
  };
};

/** A column of the catalogue as a draft, for changing it. */
export const fromColumn = (c: Column): ColumnDraft => {
  const m = c.managed;
  const type = (m?.type ?? "text") as ManagedType;
  const d = m?.default ?? null;
  return {
    key: c.id,
    name: c.name,
    type,
    nullable: c.nullable,
    unique: m?.unique ?? false,
    defaultKind: !d
      ? "none"
      : "now" in d
        ? "now"
        : "uuid" in d
          ? "uuid"
          : "value",
    defaultValue: d && "value" in d ? String(d.value) : "",
    enumText: "",
    enumKept: (m?.enumValues ?? []).map((value) => ({
      value,
      rename: value,
      removed: false,
    })),
    description: c.description ?? "",
  };
};

/** What the key strategy of a key column of this type can be. */
export const strategiesOf = (type: ManagedType): KeyStrategy[] =>
  type === "number"
    ? ["identity", "supplied"]
    : type === "uuid"
      ? ["uuid", "supplied"]
      : ["supplied"];

export const strategyLabel = (s: KeyStrategy): string =>
  s === "supplied" ? "Supplied by the writer" : "Generated";

/** The strategy a key of this type starts with. */
export const defaultStrategy = (type: ManagedType): KeyStrategy =>
  strategiesOf(type)[0]!;

export interface TableProblems {
  name?: string;
  /** By the column's draft key. */
  columns: Record<string, ColumnProblems>;
  primaryKey?: string;
  keyStrategy?: string;
}

/**
 * Why a table cannot be defined as drafted. `primaryKey` is the draft key of
 * the key column, or null for the system column `id`.
 */
export const tableProblems = (
  name: string,
  columns: ColumnDraft[],
  primaryKey: string | null,
  keyStrategy: KeyStrategy
): TableProblems => {
  const out: TableProblems = { columns: {} };
  const tableName = nameProblem(name.trim());
  if (tableName) out.name = tableName;
  const seen = new Set<string>();
  for (const c of columns) {
    const problems = columnProblems(c);
    const n = c.name.trim();
    if (!problems.name && seen.has(n)) {
      problems.name = "Another column has this name.";
    }
    seen.add(n);
    if (Object.keys(problems).length > 0) out.columns[c.key] = problems;
  }
  if (primaryKey !== null) {
    const key = columns.find((c) => c.key === primaryKey);
    if (!key) {
      out.primaryKey = "The key must be one of the columns.";
    } else if (!KEY_TYPES.includes(key.type)) {
      out.primaryKey = "A primary key is a text, number or uuid column.";
    } else if (!strategiesOf(key.type).includes(keyStrategy)) {
      out.keyStrategy =
        keyStrategy === "identity"
          ? "Only a number key can be generated as a count."
          : "Only a uuid key can be generated as a uuid.";
    }
  }
  return out;
};

export const hasProblems = (p: TableProblems): boolean =>
  !!p.name ||
  !!p.primaryKey ||
  !!p.keyStrategy ||
  Object.keys(p.columns).length > 0;

const sameDefault = (a: ColumnDraft, b: ColumnDraft): boolean =>
  a.defaultKind === b.defaultKind &&
  (a.defaultKind !== "value" ||
    a.defaultValue.trim() === b.defaultValue.trim());

/** The renames the person asked for, one control per value; never worked out from the list. */
export const explicitRenames = (d: ColumnDraft): Record<string, string> =>
  Object.fromEntries(
    d.enumKept
      .filter((e) => !e.removed && e.rename.trim() !== e.value)
      .map((e) => [e.value, e.rename.trim()])
  );

/** What changed between a column as it was and as edited; empty when nothing did. */
export const changeOf = (was: ColumnDraft, now: ColumnDraft) => {
  const change: {
    name?: string;
    type?: ManagedType;
    nullable?: boolean;
    unique?: boolean;
    default?: ColumnDefault | null;
    enum?: string[] | null;
    enumRenames?: Record<string, string>;
    description?: string;
  } = {};
  if (now.name.trim() !== was.name) change.name = now.name.trim();
  if (now.type !== was.type) change.type = now.type;
  if (now.nullable !== was.nullable) change.nullable = now.nullable;
  if (now.unique !== was.unique) change.unique = now.unique;
  if (
    !sameDefault(was, now) ||
    (now.type !== was.type && now.defaultKind !== "none")
  ) {
    change.default = defaultOf(now);
  }
  const oldValues = allowedValues(was);
  const newValues = allowedValues(now);
  if (oldValues.join("\n") !== newValues.join("\n")) {
    change.enum = newValues.length > 0 ? newValues : null;
    const renames = explicitRenames(now);
    if (Object.keys(renames).length > 0) change.enumRenames = renames;
  }
  if (now.description.trim() !== was.description.trim()) {
    change.description = now.description.trim();
  }
  return change;
};
