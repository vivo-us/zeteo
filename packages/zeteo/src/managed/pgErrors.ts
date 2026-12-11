import { UploadSourceBusyError, type AppError } from "../utils/errors.js";
import type { CatalogTable } from "../uploads/mergedViews.js";
import { errorChain } from "../utils/prismaErrors.js";
import { constraintName } from "./ddl.js";
import {
  EnumViolationError,
  InvalidValueError,
  ReferenceNotFoundError,
  RequiredColumnError,
  RowReferencedError,
  UniqueViolationError,
} from "./errors.js";

/** The first Postgres error on the chain: the object carrying a five-character SQLSTATE. */
const pgErrorOf = (err: unknown): Record<string, unknown> | undefined =>
  errorChain(err).find(
    (o) => typeof o["code"] === "string" && /^[0-9A-Z]{5}$/.test(o["code"])
  );

/**
 * A Postgres error from a write as Zeteo's error, or undefined for any other
 * (the caller then answers a generic 500: no database text reaches a caller).
 * Columns are found from constraint names (`constraintName`) and the
 * error's own column field, never put in a message from its text. `delete`
 * says a foreign-key violation is a row still referenced.
 */
export const mapPgError = (
  err: unknown,
  table: CatalogTable,
  operation: "write" | "delete" = "write"
): AppError | undefined => {
  const pg = pgErrorOf(err);
  if (!pg) return undefined;
  const constraint =
    typeof pg["constraint"] === "string" ? pg["constraint"] : undefined;
  const named = (suffix: "key" | "enum" | "uuid"): string | undefined =>
    table.columns.find(
      (c) => constraintName(table.name, c.name, suffix) === constraint
    )?.name;
  // The column of a key violation, from the detail's `Key (col)=(...)`: only a name the table has.
  const detailColumn = (): string | undefined => {
    const m = /^Key \(([^)]*)\)=/.exec(String(pg["detail"] ?? ""));
    return m && table.columns.some((c) => c.name === m[1]) ? m[1] : undefined;
  };
  switch (pg["code"]) {
    case "23505": {
      const column =
        named("key") ??
        (constraint === constraintName(table.name, null, "pkey")
          ? table.columns.find((c) => c.isPrimaryKey)?.name
          : undefined) ??
        detailColumn();
      return new UniqueViolationError(column);
    }
    case "23503":
      return operation === "delete"
        ? new RowReferencedError()
        : new ReferenceNotFoundError(detailColumn());
    // A RESTRICT foreign key: the row is still referenced (a key change is refused before it gets here).
    case "23001":
      return new RowReferencedError();
    case "23502": {
      const c = pg["column"];
      return new RequiredColumnError(
        typeof c === "string" && table.columns.some((x) => x.name === c)
          ? c
          : undefined
      );
    }
    case "23514": {
      const enumColumn = named("enum");
      if (enumColumn) return new EnumViolationError(enumColumn);
      const uuidColumn = named("uuid");
      return uuidColumn
        ? new InvalidValueError(uuidColumn, "expected a uuid")
        : undefined;
    }
    case "55P03":
    case "57014":
      return new UploadSourceBusyError();
    default:
      return undefined;
  }
};
