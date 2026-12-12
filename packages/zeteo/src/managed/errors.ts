import { AppError } from "../utils/errors.js";

/** A non-null column added to a table with rows, with no default to fill them. */
export class ColumnNeedsDefaultError extends AppError {
  constructor(column: string) {
    super(
      409,
      "column_needs_default",
      `Column "${column}" is not nullable and the table has rows: give it a default`,
      { details: { column } }
    );
    this.name = "ColumnNeedsDefaultError";
  }
}

/** Existing rows break a constraint a change would add; `values` only when the caller may read them. */
export class ConstraintInvalidError extends AppError {
  constructor(
    column: string,
    constraint: "not_null" | "unique" | "enum" | "foreign_key",
    count: number,
    values?: string[]
  ) {
    super(
      409,
      "constraint_invalid",
      `${count} existing ${count === 1 ? "row breaks" : "rows break"} the ${constraint.replace("_", " ")} constraint on column "${column}"`,
      {
        details: {
          column,
          constraint,
          count,
          ...(values !== undefined && { values }),
        },
      }
    );
    this.name = "ConstraintInvalidError";
  }
}

export class EnumValueInUseError extends AppError {
  constructor(column: string, value: string, count: number) {
    super(
      409,
      "enum_value_in_use",
      `${count} ${count === 1 ? "row uses" : "rows use"} a value of column "${column}" that the change removes`,
      { details: { column, value, count } }
    );
    this.name = "EnumValueInUseError";
  }
}

/** The column chosen as the key is not unique and non-null (or not a type that can be a key). */
export class PrimaryKeyInvalidError extends AppError {
  constructor(
    message: string,
    details: { column: string; count?: number; values?: string[] }
  ) {
    super(409, "primary_key_invalid", message, { details });
    this.name = "PrimaryKeyInvalidError";
  }
}

export class PrimaryKeyReferencedError extends AppError {
  constructor() {
    super(
      409,
      "primary_key_referenced",
      "A relation points at the current primary key; remove it first"
    );
    this.name = "PrimaryKeyReferencedError";
  }
}

export class TableReferencedError extends AppError {
  constructor(from: string) {
    super(
      409,
      "table_referenced",
      `The table "${from}" has a foreign key pointing at this table; remove the relation first`,
      { details: { table: from } }
    );
    this.name = "TableReferencedError";
  }
}

/** The key column cannot be dropped, retyped or made nullable. */
export class PrimaryKeyImmutableError extends AppError {
  constructor(message = "The primary key cannot be changed this way") {
    super(422, "primary_key_immutable", message);
    this.name = "PrimaryKeyImmutableError";
  }
}

/** A system column is read only. */
export class ReadOnlyColumnError extends AppError {
  constructor(column: string) {
    super(
      422,
      "read_only_column",
      `${column} is a system column and cannot be changed`,
      { details: { column } }
    );
    this.name = "ReadOnlyColumnError";
  }
}

/** A change that does not fit the column it makes (an enum on a number column, a default outside the enum...). */
export class InvalidColumnError extends AppError {
  constructor(message: string, issues: { path: string; message: string }[]) {
    super(422, "invalid_column", message, { details: { issues } });
    this.name = "InvalidColumnError";
  }
}

/** A retype some values do not survive; names the rows by their keys. */
export class ManagedCastFailedError extends AppError {
  /** `keys` are left out when the caller may not read the rows. */
  constructor(table: string, column: string, count: number, keys?: string[]) {
    super(
      422,
      "cast_failed",
      `Column "${column}" of table "${table}" has values that are not of its new type`,
      { details: { table, column, count, ...(keys !== undefined && { keys }) } }
    );
    this.name = "ManagedCastFailedError";
  }
}

/** A table-level change on a table that is not managed. */
export class NotAManagedTableError extends AppError {
  constructor() {
    super(
      409,
      "not_a_managed_table",
      "This table is not a managed table; it has no definition to change"
    );
    this.name = "NotAManagedTableError";
  }
}

/** A file-only route (re-upload, retype by reload) on a managed table. */
export class NotAFileTableError extends AppError {
  constructor() {
    super(
      409,
      "not_a_file_table",
      "This table is a managed table, not a file's; change its columns through its definition"
    );
    this.name = "NotAFileTableError";
  }
}

/** The column a foreign key points at is neither the target's primary key nor unique. */
export class ForeignKeyTargetInvalidError extends AppError {
  constructor(column: string) {
    super(
      422,
      "foreign_key_target_invalid",
      `Column "${column}" is neither the primary key nor a unique column of its table, so a foreign key cannot point at it`,
      { details: { column } }
    );
    this.name = "ForeignKeyTargetInvalidError";
  }
}

/** A write grant must cover every column, so a required column never makes an insert impossible. */
export class WriteGrantNeedsAllColumnsError extends AppError {
  constructor() {
    super(
      422,
      "write_grant_needs_all_columns",
      "A grant that can write must cover every column of the table"
    );
    this.name = "WriteGrantNeedsAllColumnsError";
  }
}

/**
 * The table's rows cannot be written: it is a file, Sheets or merged table.
 * A grant asking for it is a 422 (the default); a row write is a 409.
 */
export class TableNotWritableError extends AppError {
  constructor(status: 409 | 422 = 409) {
    super(
      status,
      "table_not_writable",
      "Only a managed table's rows can be written"
    );
    this.name = "TableNotWritableError";
  }
}

/** A value that does not fit its column's type. */
export class InvalidValueError extends AppError {
  constructor(column: string, reason: string) {
    super(
      422,
      "invalid_value",
      `The value for column "${column}" is not valid: ${reason}`,
      { details: { column, reason } }
    );
    this.name = "InvalidValueError";
  }
}

/** A value that is not one of an enum column's. */
export class EnumViolationError extends AppError {
  constructor(column: string) {
    super(
      422,
      "enum_violation",
      `The value for column "${column}" is not one of its allowed values`,
      { details: { column } }
    );
    this.name = "EnumViolationError";
  }
}

/** A row key in the URL that is not a key of the table's type. */
export class InvalidKeyError extends AppError {
  constructor(reason: string) {
    super(400, "invalid_key", `The row key is not valid: ${reason}`);
    this.name = "InvalidKeyError";
  }
}

export class UniqueViolationError extends AppError {
  constructor(column?: string) {
    super(
      409,
      "unique_violation",
      column === undefined
        ? "A row with this value already exists"
        : `A row with this value of column "${column}" already exists`,
      { details: column === undefined ? undefined : { column } }
    );
    this.name = "UniqueViolationError";
  }
}

/** A write names a row of another table that does not exist (or is hidden: the answer is the same). */
export class ReferenceNotFoundError extends AppError {
  constructor(column?: string) {
    super(
      422,
      "reference_not_found",
      column === undefined
        ? "A value refers to a row that does not exist"
        : `The value of column "${column}" refers to a row that does not exist`,
      { details: column === undefined ? undefined : { column } }
    );
    this.name = "ReferenceNotFoundError";
  }
}

/** A delete of a row other rows still point at, or a change of the value they point at. */
export class RowReferencedError extends AppError {
  constructor() {
    super(
      409,
      "row_referenced",
      "Other rows still refer to this row, so it cannot be deleted or have that value changed"
    );
    this.name = "RowReferencedError";
  }
}

export class RequiredColumnError extends AppError {
  constructor(column?: string) {
    super(
      422,
      "required_column",
      column === undefined
        ? "A required column has no value"
        : `Column "${column}" is required and has no value`,
      { details: column === undefined ? undefined : { column } }
    );
    this.name = "RequiredColumnError";
  }
}

/** A write names a column the table does not have (or no longer has). */
export class UnknownColumnError extends AppError {
  constructor(column: string) {
    super(422, "unknown_column", `The table has no column "${column}"`, {
      details: { column },
    });
    this.name = "UnknownColumnError";
  }
}

/** A row a write would leave outside the caller's write reach (their row rule). */
export class RowRuleViolationError extends AppError {
  constructor() {
    super(
      403,
      "row_rule_violation",
      "The row would be outside the rows you may write"
    );
    this.name = "RowRuleViolationError";
  }
}

/**
 * A table or row the caller cannot reach: missing, ungranted, outside their
 * row rule, or of an archived source all answer the same.
 */
export class RowNotFoundError extends AppError {
  constructor(what: "table" | "row") {
    super(
      404,
      "not_found_or_not_accessible",
      what === "table"
        ? "The table was not found, or you cannot access it"
        : "The row was not found, or you cannot access it"
    );
    this.name = "RowNotFoundError";
  }
}

/** `err` with the 0-based index of the batch row it is about added to its details. */
export const atIndex = (err: unknown, index: number): unknown => {
  if (err instanceof AppError) {
    err.details = { ...err.details, index };
  }
  return err;
};
