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
 * error's own column field, never put in a message from its text.
 *
 * A foreign-key violation is told apart by where it came from. Foreign keys
 * are deferred (`withWriter`), so one raised at COMMIT (`atCommit`) is a
 * parent gone since the write's own check: `reference_not_found` with no
 * column, which could tell a hidden row apart. One raised by a statement is
 * the parent side (`ON DELETE` / `ON UPDATE RESTRICT`, which are never
 * deferred): a delete, or an update of a value a foreign key into this table
 * (`incoming`, constraint names) uses, is `row_referenced`.
 */
export const mapPgError = (
  err: unknown,
  table: CatalogTable,
  operation: "write" | "delete" = "write",
  {
    atCommit = false,
    incoming,
  }: { atCommit?: boolean; incoming?: ReadonlySet<string> } = {}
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
      if (operation === "delete") return new RowReferencedError();
      if (atCommit) return new ReferenceNotFoundError();
      if (constraint !== undefined && incoming?.has(constraint)) {
        return new RowReferencedError();
      }
      return new ReferenceNotFoundError(detailColumn());
    // restrict_violation: Postgres's own foreign keys raise 23503 (above), but
    // a row still referenced is what it would mean here too.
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
