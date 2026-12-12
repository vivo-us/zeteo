import { escapeLiteral } from "../uploads/mergedSql.js";
import { NATIVE_TYPE } from "../uploads/loading.js";
import { cast, quote } from "../uploads/storage.js";
import { createHash } from "node:crypto";
import type {
  ColumnDefault,
  KeyStrategy,
  ManagedColumnDef,
  ManagedTableDef,
  ManagedType,
} from "./types.js";

const MAX_NAME_BYTES = 63;

const UUID_PATTERN =
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

/**
 * `<table>_<column>_<suffix>` (or `<name>_<suffix>`), cut to 63 bytes with a
 * 6-character hash of the full name when longer, so two long names stay apart.
 */
export const constraintName = (
  table: string,
  column: string | null,
  suffix: "enum" | "uuid" | "key" | "pkey" | "fk"
): string => {
  const full =
    column === null ? `${table}_${suffix}` : `${table}_${column}_${suffix}`;
  if (Buffer.byteLength(full) <= MAX_NAME_BYTES) return full;
  const hash = createHash("sha256").update(full).digest("hex").slice(0, 6);
  let head = "";
  for (const ch of full) {
    if (Buffer.byteLength(head + ch) > MAX_NAME_BYTES - 7) break;
    head += ch;
  }
  return `${head}_${hash}`;
};

const nativeType = (type: ManagedType): string =>
  type === "uuid" ? "text" : NATIVE_TYPE[type];

const qualified = (schema: string, table: string) =>
  `${quote(schema)}.${quote(table)}`;

const defaultSql = (type: ManagedType, d: ColumnDefault): string => {
  if ("now" in d) return "now()";
  if ("uuid" in d) return "gen_random_uuid()::text";
  const v = d.value;
  if (typeof v === "string") {
    return type === "text" || type === "uuid"
      ? escapeLiteral(v)
      : `${escapeLiteral(v)}::${nativeType(type)}`;
  }
  if (typeof v === "boolean") return v ? "true" : "false";
  if (!Number.isFinite(v)) throw new Error("A numeric default must be finite");
  return String(v);
};

const enumCheck = (table: string, column: string, values: string[]): string =>
  `CONSTRAINT ${quote(constraintName(table, column, "enum"))} CHECK (${quote(column)} IN (${values.map(escapeLiteral).join(", ")}))`;

const uuidCheck = (table: string, column: string): string =>
  `CONSTRAINT ${quote(constraintName(table, column, "uuid"))} CHECK (${quote(column)} ~ ${escapeLiteral(UUID_PATTERN)})`;

const columnSql = (c: ManagedColumnDef, strategy?: KeyStrategy): string => {
  if (strategy === "identity") {
    return `${quote(c.name)} bigint GENERATED ALWAYS AS IDENTITY NOT NULL`;
  }
  const def: ColumnDefault | undefined =
    c.default ?? (strategy === "uuid" ? { uuid: true } : undefined);
  return [
    quote(c.name),
    nativeType(c.type),
    c.nullable && strategy === undefined ? "NULL" : "NOT NULL",
    ...(def === undefined ? [] : [`DEFAULT ${defaultSql(c.type, def)}`]),
  ].join(" ");
};

/** The statements creating a managed table; the caller runs them in order. */
export const createTableSql = (
  schema: string,
  def: ManagedTableDef
): string[] => {
  const key = def.primaryKey;
  const parts: string[] = [
    key === undefined
      ? `${quote("id")} bigint GENERATED ALWAYS AS IDENTITY`
      : `${quote("id")} bigint GENERATED ALWAYS AS IDENTITY NOT NULL CONSTRAINT ${quote(constraintName(def.name, "id", "key"))} UNIQUE`,
    `${quote("version")} integer NOT NULL DEFAULT 1`,
    `${quote("created_at")} ${NATIVE_TYPE.timestamp} NOT NULL DEFAULT now()`,
    `${quote("updated_at")} ${NATIVE_TYPE.timestamp} NOT NULL DEFAULT now()`,
    ...def.columns.map((c) =>
      columnSql(c, c.name === key ? (def.keyStrategy ?? "supplied") : undefined)
    ),
    `CONSTRAINT ${quote(constraintName(def.name, null, "pkey"))} PRIMARY KEY (${quote(key ?? "id")})`,
  ];
  for (const c of def.columns) {
    if (c.type === "uuid") parts.push(uuidCheck(def.name, c.name));
    if (c.enum !== undefined) parts.push(enumCheck(def.name, c.name, c.enum));
    if (c.unique) {
      parts.push(
        `CONSTRAINT ${quote(constraintName(def.name, c.name, "key"))} UNIQUE (${quote(c.name)})`
      );
    }
  }
  return [`CREATE TABLE ${qualified(schema, def.name)} (${parts.join(", ")})`];
};

/**
 * Reader: SELECT. Writer: USAGE on the schema, SELECT, INSERT, UPDATE and
 * DELETE on the table and USAGE on the sequence behind `id` and, for an
 * identity key, behind `keyColumn`, nothing else.
 */
export const grantRolesSql = (
  schema: string,
  table: string,
  reader: string,
  writer: string,
  keyColumn?: string
): string[] => {
  const t = qualified(schema, table);
  const sequence = (column: string) =>
    `DO $grant$ BEGIN EXECUTE format('GRANT USAGE ON SEQUENCE %s TO %I', pg_get_serial_sequence(${escapeLiteral(t)}, ${escapeLiteral(column)}), ${escapeLiteral(writer)}); END $grant$`;
  return [
    `GRANT SELECT ON ${t} TO ${quote(reader)}`,
    `GRANT USAGE ON SCHEMA ${quote(schema)} TO ${quote(writer)}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ${t} TO ${quote(writer)}`,
    sequence("id"),
    ...(keyColumn === undefined ? [] : [sequence(keyColumn)]),
  ];
};

const alter = (schema: string, table: string, action: string) =>
  `ALTER TABLE ${qualified(schema, table)} ${action}`;

/** Adds a column with its checks and unique constraint. */
export const addColumnSql = (
  schema: string,
  table: string,
  c: ManagedColumnDef
): string[] => [
  alter(schema, table, `ADD COLUMN ${columnSql(c)}`),
  ...(c.type === "uuid" ? uuidCheckSql(schema, table, c.name) : []),
  ...(c.enum === undefined ? [] : setEnumSql(schema, table, c.name, c.enum)),
  ...(c.unique ? setUniqueSql(schema, table, c.name, true) : []),
];

export const dropColumnSql = (
  schema: string,
  table: string,
  column: string
): string[] => [alter(schema, table, `DROP COLUMN ${quote(column)}`)];

/** Which named constraints a column has, so a rename carries them along. */
export interface ColumnConstraints {
  uuid?: boolean;
  enum?: boolean;
  unique?: boolean;
}

/** What a table's rename must carry along: the named constraints its definition has. */
export interface TableConstraints {
  columns: { name: string; has: ColumnConstraints }[];
}

/** Renames a table and every constraint named after it, so a later change finds them by the new name. */
export const renameTableSql = (
  schema: string,
  from: string,
  to: string,
  { columns }: TableConstraints
): string[] => {
  const rename = (old: string, next: string) =>
    alter(schema, to, `RENAME CONSTRAINT ${quote(old)} TO ${quote(next)}`);
  const named = (
    column: string | null,
    suffix: "uuid" | "enum" | "key" | "pkey"
  ) =>
    rename(
      constraintName(from, column, suffix),
      constraintName(to, column, suffix)
    );
  return [
    alter(schema, from, `RENAME TO ${quote(to)}`),
    named(null, "pkey"),
    ...columns.flatMap((c) => [
      ...(c.has.uuid ? [named(c.name, "uuid")] : []),
      ...(c.has.enum ? [named(c.name, "enum")] : []),
      ...(c.has.unique ? [named(c.name, "key")] : []),
    ]),
  ];
};

export const renameColumnSql = (
  schema: string,
  table: string,
  from: string,
  to: string,
  has: ColumnConstraints = {}
): string[] => {
  const rename = (suffix: "uuid" | "enum" | "key") =>
    alter(
      schema,
      table,
      `RENAME CONSTRAINT ${quote(constraintName(table, from, suffix))} TO ${quote(constraintName(table, to, suffix))}`
    );
  return [
    alter(schema, table, `RENAME COLUMN ${quote(from)} TO ${quote(to)}`),
    ...(has.uuid ? [rename("uuid")] : []),
    ...(has.enum ? [rename("enum")] : []),
    ...(has.unique ? [rename("key")] : []),
  ];
};

/** The value a retype gives `column`: the casts an upload load uses, read from the column as text. */
export const retypeUsing = (column: string, type: ManagedType): string => {
  const text = `${quote(column)}::text`;
  // Text keeps what it holds, empty strings too; an upload's text cast makes them null.
  return type === "uuid"
    ? `lower(NULLIF(btrim(${text}), ''))`
    : type === "text"
      ? text
      : cast(type, text);
};

/** Changes a column's type with `retypeUsing`'s casts. */
export const retypeColumnSql = (
  schema: string,
  table: string,
  column: string,
  type: ManagedType,
  from?: ManagedType
): string[] => {
  const using = retypeUsing(column, type);
  return [
    ...(from === "uuid" && type !== "uuid"
      ? [
          alter(
            schema,
            table,
            `DROP CONSTRAINT ${quote(constraintName(table, column, "uuid"))}`
          ),
        ]
      : []),
    alter(
      schema,
      table,
      `ALTER COLUMN ${quote(column)} TYPE ${nativeType(type)} USING ${using}`
    ),
    ...(type === "uuid" && from !== undefined && from !== "uuid"
      ? uuidCheckSql(schema, table, column)
      : []),
  ];
};

export const setNullableSql = (
  schema: string,
  table: string,
  column: string,
  nullable: boolean
): string[] => [
  alter(
    schema,
    table,
    `ALTER COLUMN ${quote(column)} ${nullable ? "DROP" : "SET"} NOT NULL`
  ),
];

export const setUniqueSql = (
  schema: string,
  table: string,
  column: string,
  unique: boolean
): string[] => {
  const name = quote(constraintName(table, column, "key"));
  return [
    unique
      ? alter(schema, table, `ADD CONSTRAINT ${name} UNIQUE (${quote(column)})`)
      : alter(schema, table, `DROP CONSTRAINT IF EXISTS ${name}`),
  ];
};

export const setDefaultSql = (
  schema: string,
  table: string,
  column: string,
  type: ManagedType,
  def: ColumnDefault | null
): string[] => [
  alter(
    schema,
    table,
    def === null
      ? `ALTER COLUMN ${quote(column)} DROP DEFAULT`
      : `ALTER COLUMN ${quote(column)} SET DEFAULT ${defaultSql(type, def)}`
  ),
];

/** Replaces the column's enum check; `null` leaves none. */
export const setEnumSql = (
  schema: string,
  table: string,
  column: string,
  values: string[] | null
): string[] => [
  alter(
    schema,
    table,
    `DROP CONSTRAINT IF EXISTS ${quote(constraintName(table, column, "enum"))}`
  ),
  ...(values === null
    ? []
    : [alter(schema, table, `ADD ${enumCheck(table, column, values)}`)]),
];

/** Adds the lower-case canonical format check of a uuid column. */
export const uuidCheckSql = (
  schema: string,
  table: string,
  column: string
): string[] => [alter(schema, table, `ADD ${uuidCheck(table, column)}`)];

/**
 * Makes an identity column a plain number column: its generator goes (the
 * values stay) and it takes the type every other number column has.
 */
export const dropIdentitySql = (
  schema: string,
  table: string,
  column: string
): string[] => [
  alter(schema, table, `ALTER COLUMN ${quote(column)} DROP IDENTITY`),
  alter(
    schema,
    table,
    `ALTER COLUMN ${quote(column)} TYPE ${NATIVE_TYPE.number}`
  ),
];

/** Replaces the primary key: `column` null means the system `id`. */
export const setPrimaryKeySql = (
  schema: string,
  table: string,
  column: string | null
): string[] => [
  alter(
    schema,
    table,
    `DROP CONSTRAINT ${quote(constraintName(table, null, "pkey"))}`
  ),
  alter(
    schema,
    table,
    `ADD CONSTRAINT ${quote(constraintName(table, null, "pkey"))} PRIMARY KEY (${quote(column ?? "id")})`
  ),
];

export const addForeignKeySql = (
  schema: string,
  from: string,
  fromColumn: string,
  to: string,
  toColumn: string,
  name: string
): string =>
  alter(
    schema,
    from,
    `ADD CONSTRAINT ${quote(constraintName(name, null, "fk"))} FOREIGN KEY (${quote(fromColumn)}) REFERENCES ${qualified(schema, to)} (${quote(toColumn)}) ON DELETE RESTRICT ON UPDATE RESTRICT DEFERRABLE INITIALLY IMMEDIATE`
  );

export const dropForeignKeySql = (
  schema: string,
  table: string,
  name: string
): string =>
  alter(
    schema,
    table,
    `DROP CONSTRAINT ${quote(constraintName(name, null, "fk"))}`
  );
