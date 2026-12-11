// @module-tag unit
// @module-tag platform
import { parseKey, rowToWire, toParam } from "../../managed/rowValues.js";
import type { ManagedColumnMeta } from "../../managed/types.js";
import { describe, expect, it } from "vitest";

const meta = (
  type: ManagedColumnMeta["type"],
  enumValues: string[] | null = null
): ManagedColumnMeta => ({
  type,
  unique: false,
  default: null,
  enumValues,
  system: false,
});

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as { code: string; statusCode: number }).code;
  }
  return undefined;
};

describe("toParam", () => {
  it("passes null on", () => {
    expect(toParam(meta("text"), null, "c")).toBeNull();
  });

  it("takes text up to 1 MB and refuses more, NUL and non-strings", () => {
    expect(toParam(meta("text"), "hi", "c")).toBe("hi");
    expect(code(() => toParam(meta("text"), "a".repeat(1_048_577), "c"))).toBe(
      "invalid_value"
    );
    expect(code(() => toParam(meta("text"), "a\u0000b", "c"))).toBe(
      "invalid_value"
    );
    expect(code(() => toParam(meta("text"), 5, "c"))).toBe("invalid_value");
  });

  it("checks enum membership", () => {
    const m = meta("text", ["a", "b"]);
    expect(toParam(m, "a", "c")).toBe("a");
    expect(code(() => toParam(m, "z", "c"))).toBe("enum_violation");
  });

  it("takes numbers as JSON numbers or plain decimal strings, exact", () => {
    expect(toParam(meta("number"), 42, "c")).toBe("42");
    expect(toParam(meta("number"), 1e-7, "c")).toBe("0.0000001");
    expect(toParam(meta("number"), "0.10", "c")).toBe("0.10");
    expect(toParam(meta("number"), "-5", "c")).toBe("-5");
    expect(code(() => toParam(meta("number"), "1e3", "c"))).toBe(
      "invalid_value"
    );
    expect(code(() => toParam(meta("number"), "0x10", "c"))).toBe(
      "invalid_value"
    );
    expect(code(() => toParam(meta("number"), NaN, "c"))).toBe("invalid_value");
    expect(code(() => toParam(meta("number"), true, "c"))).toBe(
      "invalid_value"
    );
  });

  it("takes booleans only as booleans", () => {
    expect(toParam(meta("boolean"), false, "c")).toBe(false);
    expect(code(() => toParam(meta("boolean"), "true", "c"))).toBe(
      "invalid_value"
    );
  });

  it("takes real dates only", () => {
    expect(toParam(meta("date"), "2026-02-28", "c")).toBe("2026-02-28");
    expect(toParam(meta("date"), "2028-02-29", "c")).toBe("2028-02-29");
    expect(code(() => toParam(meta("date"), "2026-02-30", "c"))).toBe(
      "invalid_value"
    );
    expect(code(() => toParam(meta("date"), "2026-2-3", "c"))).toBe(
      "invalid_value"
    );
  });

  it("takes ISO 8601 timestamps, no zone meaning UTC", () => {
    expect(toParam(meta("timestamp"), "2026-02-01T10:00:00.000Z", "c")).toBe(
      "2026-02-01T10:00:00.000Z"
    );
    expect(toParam(meta("timestamp"), "2026-02-01T10:00:00+02:00", "c")).toBe(
      "2026-02-01T10:00:00+02:00"
    );
    expect(toParam(meta("timestamp"), "2026-02-01T10:00:00", "c")).toBe(
      "2026-02-01T10:00:00Z"
    );
    expect(code(() => toParam(meta("timestamp"), "2026-02-01", "c"))).toBe(
      "invalid_value"
    );
    expect(
      code(() => toParam(meta("timestamp"), "2026-02-01T25:00:00Z", "c"))
    ).toBe("invalid_value");
  });

  it("takes uuids, lower-cased", () => {
    const u = "123E4567-E89B-12D3-A456-426614174000";
    expect(toParam(meta("uuid"), u, "c")).toBe(u.toLowerCase());
    expect(code(() => toParam(meta("uuid"), "nope", "c"))).toBe(
      "invalid_value"
    );
  });

  it("names the column and a reason", () => {
    try {
      toParam(meta("date"), "x", "when");
    } catch (err) {
      expect((err as { details: unknown }).details).toMatchObject({
        column: "when",
      });
      expect((err as { statusCode: number }).statusCode).toBe(422);
    }
  });
});

describe("parseKey", () => {
  it("decodes a text key", () => {
    expect(parseKey(meta("text"), "a%2Fb%20c")).toBe("a/b c");
  });
  it("refuses a malformed encoding, an empty key and a NUL", () => {
    expect(code(() => parseKey(meta("text"), "%E0%A4%A"))).toBe("invalid_key");
    expect(code(() => parseKey(meta("text"), ""))).toBe("invalid_key");
    expect(code(() => parseKey(meta("text"), "a%00b"))).toBe("invalid_key");
  });
  it("takes a number key as a plain decimal, refusing an exponent", () => {
    expect(parseKey(meta("number"), "42")).toBe("42");
    expect(code(() => parseKey(meta("number"), "1e3"))).toBe("invalid_key");
    expect(code(() => parseKey(meta("number"), "abc"))).toBe("invalid_key");
  });
  it("lower-cases a uuid key", () => {
    expect(parseKey(meta("uuid"), "123E4567-E89B-12D3-A456-426614174000")).toBe(
      "123e4567-e89b-12d3-a456-426614174000"
    );
  });
  it("refuses a column that cannot be a key", () => {
    expect(code(() => parseKey(meta("date"), "2026-01-01"))).toBe(
      "invalid_key"
    );
  });
  it("is a 400", () => {
    try {
      parseKey(meta("number"), "x");
    } catch (err) {
      expect((err as { statusCode: number }).statusCode).toBe(400);
    }
  });
});

describe("rowToWire", () => {
  const columns = [
    { name: "id", managed: { ...meta("number"), system: true } },
    { name: "version", managed: { ...meta("number"), system: true } },
    { name: "created_at", managed: { ...meta("timestamp"), system: true } },
    { name: "price", managed: meta("number") },
    { name: "ok", managed: meta("boolean") },
    { name: "day", managed: meta("date") },
    { name: "note", managed: meta("text") },
  ];
  it("writes values as query results do, so they write back unchanged", () => {
    const wire = rowToWire(
      {
        id: "9007199254740993",
        version: "3",
        created_at: "2026-02-01 10:00:00.5+00",
        price: "0.10",
        ok: "t",
        day: "2026-02-01",
        note: null,
      },
      columns
    );
    expect(wire).toEqual({
      id: "9007199254740993",
      version: 3,
      created_at: "2026-02-01T10:00:00.500Z",
      price: "0.10",
      ok: true,
      day: "2026-02-01",
      note: null,
    });
    expect(toParam(meta("number"), wire["price"], "price")).toBe("0.10");
    expect(toParam(meta("timestamp"), wire["created_at"], "c")).toBe(
      "2026-02-01T10:00:00.500Z"
    );
  });
});
