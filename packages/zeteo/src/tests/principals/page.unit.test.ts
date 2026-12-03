// @module-tag unit
// @module-tag platform
import { PrincipalsQuerySchema } from "../../routes/v1/principals/schemas.js";
import type { Principal } from "../../principals/directory.js";
import { pageOf } from "../../principals/page.js";
import { describe, expect, it } from "vitest";

const req = { baseUrl: "/v1/principals", path: "/all" };

const person = (name: string | null, id: string): Principal => ({
  type: "user",
  id,
  name,
  email: null,
  status: "active",
});

const all = [
  person("Bea", "3"),
  person("ada", "2"),
  person(null, "9"),
  person("Ada", "1"),
  person("Cy", "4"),
];

const read = (query: Record<string, string>) =>
  pageOf(req, PrincipalsQuerySchema.parse(query), all);

describe("pageOf", () => {
  it("sorts by name ignoring case, then id, a nameless principal last", () => {
    expect(read({}).data.map((p) => p.id)).toEqual(["1", "2", "3", "4", "9"]);
    expect(read({ sortDir: "desc" }).data.map((p) => p.id)).toEqual([
      "9",
      "4",
      "3",
      "2",
      "1",
    ]);
  });

  it("walks forward and back with the cursors", () => {
    const first = read({ limit: "2" });
    expect(first).toMatchObject({ hasMore: true, limit: 2, prevCursor: null });
    const second = read({ limit: "2", cursor: first.nextCursor! });
    expect(second.data.map((p) => p.id)).toEqual(["3", "4"]);
    const third = read({ limit: "2", cursor: second.nextCursor! });
    expect(third.data.map((p) => p.id)).toEqual(["9"]);
    expect(third).toMatchObject({ hasMore: false, nextCursor: null });
    const back = read({ limit: "2", cursor: third.prevCursor! });
    expect(back.data.map((p) => p.id)).toEqual(["3", "4"]);
    const start = read({ limit: "2", cursor: back.prevCursor! });
    expect(start.data.map((p) => p.id)).toEqual(["1", "2"]);
    expect(start.prevCursor).toBeNull();
  });

  it("refuses a cursor read under another sort direction or filters", () => {
    const first = read({ limit: "2" });
    expect(() =>
      read({ limit: "2", sortDir: "desc", cursor: first.nextCursor! })
    ).toThrow(/invalid|another/i);
    expect(() =>
      read({
        limit: "2",
        "filter[type]": "user",
        cursor: first.nextCursor!,
      })
    ).toThrow();
  });
});
