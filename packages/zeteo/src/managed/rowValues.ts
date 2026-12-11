import type { ManagedColumnMeta } from "./types.js";
import {
  normaliseValue,
  plainNumber,
  type WireKind,
} from "../adapters/sql/values.js";
import {
  InvalidKeyError,
  InvalidValueError,
  EnumViolationError,
} from "./errors.js";

/** The longest text value written. */
export const MAX_TEXT_BYTES = 1_048_576;
const MAX_NUMBER_CHARS = 1_000;
const MAX_KEY_BYTES = 1_024;

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?([Zz]|[+-]\d{2}:\d{2})?$/;

const validDate = (text: string): boolean => {
  const m = DATE.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1) return false;
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  );
};

const timestampOf = (text: string): string | undefined => {
  const m = TIMESTAMP.exec(text);
  if (!m || !validDate(m[1]!)) return undefined;
  if (Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4]) > 59) {
    return undefined;
  }
  const zone = m[6];
  if (zone && zone !== "Z" && zone !== "z") {
    if (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59) {
      return undefined;
    }
  }
  // A timestamp with no zone is UTC, as the session reads it.
  return zone === undefined ? `${text}Z` : text;
};

/**
 * A request value as the parameter a write binds, by the column's type: text
 * (at most 1 MB, no NUL), numbers as a JSON number or a plain decimal string
 * (kept exact, no exponent), booleans, `YYYY-MM-DD` dates, ISO 8601
 * timestamps, uuids (lower-cased), and an enum column's own values only.
 * `null` is passed on: the database holds a column to its nullability.
 */
export const toParam = (
  meta: ManagedColumnMeta,
  value: unknown,
  column: string
): unknown => {
  if (value === null) return null;
  const bad = (reason: string) => new InvalidValueError(column, reason);
  switch (meta.type) {
    case "text": {
      if (typeof value !== "string") throw bad("expected a string");
      if (value.includes("\u0000")) throw bad("contains a NUL character");
      if (Buffer.byteLength(value) > MAX_TEXT_BYTES) throw bad("too long");
      if (meta.enumValues && !meta.enumValues.includes(value)) {
        throw new EnumViolationError(column);
      }
      return value;
    }
    case "number": {
      if (typeof value === "number") {
        if (!Number.isFinite(value)) throw bad("expected a finite number");
        return plainNumber(value);
      }
      if (
        typeof value !== "string" ||
        value.length > MAX_NUMBER_CHARS ||
        !DECIMAL.test(value)
      ) {
        throw bad("expected a number or a decimal string");
      }
      return value;
    }
    case "boolean":
      if (typeof value !== "boolean") throw bad("expected true or false");
      return value;
    case "date":
      if (typeof value !== "string" || !validDate(value)) {
        throw bad("expected a date as YYYY-MM-DD");
      }
      return value;
    case "timestamp": {
      const parsed = typeof value === "string" ? timestampOf(value) : undefined;
      if (parsed === undefined) throw bad("expected an ISO 8601 timestamp");
      return parsed;
    }
    case "uuid":
      if (typeof value !== "string" || !UUID.test(value)) {
        throw bad("expected a uuid");
      }
      return value.toLowerCase();
  }
};

const SYSTEM_WIRE: Record<string, WireKind> = {
  id: "int64",
  version: "number",
  created_at: "timestamp",
  updated_at: "timestamp",
};

const USER_WIRE: Record<ManagedColumnMeta["type"], WireKind> = {
  text: "text",
  uuid: "text",
  number: "decimal",
  boolean: "boolean",
  date: "date",
  timestamp: "timestamp",
};

/** How a column's value travels in a result, as the query engine writes it. */
export const wireOfColumn = (c: {
  name: string;
  managed: ManagedColumnMeta | null;
}): WireKind =>
  c.managed && !c.managed.system
    ? USER_WIRE[c.managed.type]
    : (SYSTEM_WIRE[c.name] ?? "text");

/**
 * A row read as text (every column cast to text, null stays null) in the wire
 * forms of query results, so a value read can be written back unchanged.
 */
export const rowToWire = (
  row: Record<string, string | null>,
  columns: { name: string; managed: ManagedColumnMeta | null }[]
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const c of columns) {
    if (c.name in row)
      out[c.name] = normaliseValue(row[c.name]!, wireOfColumn(c));
  }
  return out;
};

/**
 * A row key from the URL's raw (still percent-encoded) segment, by the key
 * column's type: text as it decodes, a number as a plain decimal string, a
 * uuid lower-cased. Any other type cannot be a key.
 */
export const parseKey = (meta: ManagedColumnMeta, raw: string): unknown => {
  let key: string;
  try {
    key = decodeURIComponent(raw);
  } catch {
    throw new InvalidKeyError("malformed percent-encoding");
  }
  if (key === "" || key.includes("\u0000")) {
    throw new InvalidKeyError("empty or contains NUL");
  }
  if (Buffer.byteLength(key) > MAX_KEY_BYTES) {
    throw new InvalidKeyError("too long");
  }
  switch (meta.type) {
    case "text":
      return key;
    case "number":
      if (!DECIMAL.test(key)) throw new InvalidKeyError("expected a number");
      return key;
    case "uuid":
      if (!UUID.test(key)) throw new InvalidKeyError("expected a uuid");
      return key.toLowerCase();
    default:
      throw new InvalidKeyError("this column cannot be a key");
  }
};
