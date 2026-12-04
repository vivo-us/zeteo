// @module-tag unit
// @module-tag platform
import { enumFilter, textFilter, timeFilter } from "../../utils/listFilters.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  decodeCursor,
  defineList,
  encodeCursor,
  filtersOf,
  listOf,
  rowsAfter,
  type ListWindow,
} from "../../utils/cursor.js";

const keys = new Map([
  ["c1", Buffer.alloc(32, 1)],
  ["c2", Buffer.alloc(32, 2)],
]);
const list = listOf({ baseUrl: "/v1/projects", path: "/" });
const filters = filtersOf({ includeArchived: false, filterWhere: {} });
const payload = {
  l: list,
  f: filters,
  s: "name",
  d: "asc" as const,
  k: "Beta",
  id: "01937c5e-8f2a-7b3c-9d4e-5f6a7b8c9d0e",
  b: false,
};
const expected = { list, filters, sort: "name", sortDir: "asc" as const };

const refused = (message = "Invalid cursor") =>
  expect.objectContaining({ statusCode: 400, code: "invalid_cursor", message });

describe("cursor", () => {
  it("round-trips its payload", () => {
    const cursor = encodeCursor(payload, "c1", keys);
    expect(decodeCursor(cursor, expected, keys)).toMatchObject(payload);
  });

  it("still verifies under an older key after the signing key moves on", () => {
    const old = encodeCursor(payload, "c1", keys);
    expect(encodeCursor(payload, "c2", keys)).not.toBe(old);
    expect(decodeCursor(old, expected, keys)).toMatchObject(payload);
  });

  it("is refused once its key leaves CURSOR_KEYS", () => {
    const cursor = encodeCursor(payload, "c1", keys);
    const ring = new Map([["c2", Buffer.alloc(32, 2)]]);
    expect(() => decodeCursor(cursor, expected, ring)).toThrow(refused());
  });

  it("refuses a cursor whose payload was changed", () => {
    const [, tag] = encodeCursor(payload, "c1", keys).split(".");
    const forged = Buffer.from(
      JSON.stringify({ v: 1, kid: "c1", ...payload, k: "Alpha" })
    ).toString("base64url");
    expect(() => decodeCursor(`${forged}.${tag}`, expected, keys)).toThrow(
      refused()
    );
  });

  it.each(["", "nope", "a.b.c", "e30.AAAA"])("refuses %j", (raw) => {
    expect(() => decodeCursor(raw, expected, keys)).toThrow(refused());
  });

  it("refuses a cursor from another list", () => {
    const cursor = encodeCursor(payload, "c1", keys);
    const other = listOf({ baseUrl: "/v1/projects/p1/activity", path: "/" });
    expect(() =>
      decodeCursor(cursor, { ...expected, list: other }, keys)
    ).toThrow(refused("Cursor belongs to another list"));
  });

  it.each([
    { sort: "createdAt", sortDir: "asc" as const },
    { sort: "name", sortDir: "desc" as const },
  ])("refuses a cursor read with %o", (sort) => {
    const cursor = encodeCursor(payload, "c1", keys);
    expect(() => decodeCursor(cursor, { ...expected, ...sort }, keys)).toThrow(
      refused("Cursor belongs to another sort")
    );
  });

  it("refuses a cursor read with other filters", () => {
    const cursor = encodeCursor(payload, "c1", keys);
    const other = filtersOf({ includeArchived: true, filterWhere: {} });
    expect(() =>
      decodeCursor(cursor, { ...expected, filters: other }, keys)
    ).toThrow(refused("Cursor belongs to other filters"));
  });
});

describe("filtersOf", () => {
  it("ignores the paging parameters and the order of keys", () => {
    expect(
      filtersOf({
        limit: 5,
        cursor: "x",
        sort: "a",
        sortDir: "asc",
        b: 1,
        a: 2,
      })
    ).toBe(filtersOf({ a: 2, b: 1 }));
  });

  it("changes with any filter", () => {
    expect(
      filtersOf({ filterWhere: { AND: [{ name: { equals: "a" } }] } })
    ).not.toBe(
      filtersOf({ filterWhere: { AND: [{ name: { equals: "b" } }] } })
    );
  });
});

describe("rowsAfter", () => {
  const order = (dir: "asc" | "desc", tieDir: "asc" | "desc" = "asc") => ({
    field: "name",
    dir,
    tiebreaker: "id",
    tieDir,
  });

  it("compares the tie-breaker alone when sorting by it", () => {
    expect(
      rowsAfter(
        { k: "x", id: "x" },
        { field: "id", dir: "desc", tiebreaker: "id", tieDir: "asc" },
        false
      )
    ).toEqual({ id: { lt: "x" } });
  });

  it("breaks ties on the id in the tie-breaker's direction", () => {
    expect(rowsAfter({ k: "B", id: "i" }, order("desc"), false)).toEqual({
      OR: [{ name: { lt: "B" } }, { name: "B", id: { gt: "i" } }],
    });
    expect(rowsAfter({ k: "B", id: "i" }, order("asc", "desc"), false)).toEqual(
      { OR: [{ name: { gt: "B" } }, { name: "B", id: { lt: "i" } }] }
    );
  });

  it("reaches the NULLs that sort last ascending", () => {
    expect(rowsAfter({ k: "B", id: "i" }, order("asc"), true)).toEqual({
      OR: [
        { name: { gt: "B" } },
        { name: "B", id: { gt: "i" } },
        { name: null },
      ],
    });
  });

  it("goes on past the NULLs that sort first descending", () => {
    expect(rowsAfter({ k: null, id: "i" }, order("desc"), true)).toEqual({
      OR: [{ name: null, id: { gt: "i" } }, { name: { not: null } }],
    });
  });
});

// Just enough of Prisma's `where` and Postgres's ORDER BY (NULLs last
// ascending, first descending) to run a list's windows over rows in memory.
type Row = { id: string; name: string | null };

const holds = (row: Row, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([key, cond]) => {
    if (key === "AND")
      return (cond as object[]).every((w) => holds(row, w as never));
    if (key === "OR")
      return (cond as object[]).some((w) => holds(row, w as never));
    const value = row[key as keyof Row];
    if (cond === null || typeof cond !== "object") return value === cond;
    return Object.entries(cond).every(([op, arg]) => {
      if (op === "not") return arg === null ? value !== null : value !== arg;
      if (value === null) return false;
      if (op === "equals") return value === arg;
      if (op === "gt") return value > (arg as string);
      if (op === "lt") return value < (arg as string);
      throw new Error(`No ${op} in this evaluator`);
    });
  });

const compare = (a: Row, b: Row, orderBy: ListWindow["orderBy"]) => {
  for (const term of orderBy) {
    const [field, dir] = Object.entries(term)[0];
    const x = a[field as keyof Row];
    const y = b[field as keyof Row];
    if (x === y) continue;
    // Postgres: NULL is larger than any value.
    const sign = x === null ? 1 : y === null ? -1 : x < y ? -1 : 1;
    return dir === "asc" ? sign : -sign;
  }
  return 0;
};

const run = (rows: Row[], window: ListWindow) =>
  rows
    .filter((row) => holds(row, window.where))
    .sort((a, b) => compare(a, b, window.orderBy))
    .slice(0, window.take);

describe("defineList", () => {
  const people = defineList({
    sortFields: { createdAt: "id", name: "name" },
    defaultSort: "createdAt",
    filters: {
      name: { operators: ["equals", "contains"], schema: z.string() },
    },
  });
  const schema = people.schema();
  const req = { baseUrl: "/v1/people", path: "/" } as Parameters<
    typeof people.window
  >[0];

  it("defaults to 50 a page, newest first, and refuses more than 200", () => {
    expect(schema.parse({})).toMatchObject({
      limit: 50,
      sort: "createdAt",
      sortDir: "desc",
      filterWhere: {},
    });
    expect(schema.safeParse({ limit: "201" }).success).toBe(false);
    expect(schema.safeParse({ sort: "email" }).success).toBe(false);
  });

  it("orders by the sort field, then the id", () => {
    expect(
      people.window(req, { limit: 2, sort: "name", sortDir: "desc" })
    ).toEqual({
      where: {},
      orderBy: [{ name: "desc" }, { id: "asc" }],
      take: 3,
      countWhere: {},
    });
  });

  it("answers a page and a cursor that continues it", () => {
    const query = { limit: 2, sort: "name" as const, sortDir: "asc" as const };
    const rows = [
      { id: "a", name: "Ann" },
      { id: "b", name: "Bo" },
      { id: "c", name: "Cy" },
    ];
    const page = people.page(req, query, rows, (r) => r.name);
    expect(page).toMatchObject({
      data: ["Ann", "Bo"],
      hasMore: true,
      limit: 2,
    });
    expect(
      people.window(req, { ...query, cursor: page.nextCursor! }).where
    ).toEqual({
      AND: [{ OR: [{ name: { gt: "Bo" } }, { name: "Bo", id: { gt: "b" } }] }],
    });
  });

  it("ANDs the filters with the keyset", () => {
    const query = schema.parse({ "filter[name]": "Bo", sort: "name" });
    const page = people.page(
      req,
      { ...query, limit: 1 },
      [
        { id: "a", name: "Bo" },
        { id: "b", name: "Bo" },
      ],
      (r) => r
    );
    expect(
      people.window(req, { ...query, limit: 1, cursor: page.nextCursor! }).where
    ).toEqual({
      AND: [
        { AND: [{ name: { equals: "Bo" } }] },
        { OR: [{ name: { lt: "Bo" } }, { name: "Bo", id: { gt: "a" } }] },
      ],
    });
  });

  it("refuses the cursor once a filter changes", () => {
    const query = schema.parse({ "filter[name]": "Bo" });
    const page = people.page(
      req,
      { ...query, limit: 1 },
      [{ id: "a" }, { id: "b" }],
      (r) => r
    );
    const changed = schema.parse({ "filter[name]": "Cy" });
    expect(() =>
      people.window(req, { ...changed, cursor: page.nextCursor! })
    ).toThrow(refused("Cursor belongs to other filters"));
  });

  it("answers no cursor on the last page", () => {
    const query = {
      limit: 2,
      sort: "createdAt" as const,
      sortDir: "desc" as const,
    };
    expect(people.page(req, query, [{ id: "a" }], (r) => r)).toEqual({
      data: [{ id: "a" }],
      hasMore: false,
      limit: 2,
      nextCursor: null,
      prevCursor: null,
    });
  });

  describe("paging both ways", () => {
    const nullable = defineList({
      sortFields: { createdAt: "id", name: "name" },
      defaultSort: "createdAt",
      nullable: ["name"],
    });
    // Ties and NULLs on name, so the tie-breaker and the NULL clauses matter.
    const rows: Row[] = [
      { id: "a", name: "Bo" },
      { id: "b", name: null },
      { id: "c", name: "Ann" },
      { id: "d", name: "Bo" },
      { id: "e", name: null },
      { id: "f", name: "Cy" },
      { id: "g", name: "Bo" },
    ];

    it.each([
      ["name", "asc"],
      ["name", "desc"],
      ["createdAt", "asc"],
      ["createdAt", "desc"],
    ] as const)(
      "reads every row once by %s %s, then the same pages back",
      (sort, sortDir) => {
        const base = { limit: 2, sort, sortDir };
        const read = (cursor?: string) => {
          const query = { ...base, ...(cursor && { cursor }) };
          const window = nullable.window(req, query);
          return nullable.page(req, query, run(rows, window), (r) => r.id);
        };

        const forward = [read()];
        while (forward.at(-1)!.nextCursor) {
          forward.push(read(forward.at(-1)!.nextCursor!));
        }
        const all = run(rows, { ...nullable.window(req, base), take: 99 });
        expect(forward.flatMap((p) => p.data)).toEqual(all.map((r) => r.id));
        expect(forward[0].prevCursor).toBeNull();

        const backward = [forward.at(-1)!];
        while (backward.at(-1)!.prevCursor) {
          backward.push(read(backward.at(-1)!.prevCursor!));
        }
        expect(backward.map((p) => p.data).reverse()).toEqual(
          forward.map((p) => p.data)
        );
        expect(backward.at(-1)).toMatchObject({
          prevCursor: null,
          hasMore: true,
        });
      }
    );
  });

  describe("includeTotal", () => {
    const counted = defineList({
      sortFields: { createdAt: "id" },
      defaultSort: "createdAt",
      total: true,
    });

    it("answers the total only when asked", () => {
      const query = counted.schema().parse({ includeTotal: "true" });
      expect(counted.page(req, query, [], (r) => r, 7)).toMatchObject({
        total: 7,
      });
      const plain = counted.schema().parse({});
      expect(counted.page(req, plain, [], (r) => r, 7)).not.toHaveProperty(
        "total"
      );
    });

    it("is refused by a list that doesn't give one", () => {
      expect(schema.safeParse({ includeTotal: "true" }).success).toBe(false);
    });

    it("leaves the cursor good whether or not it is asked for", () => {
      const asked = counted
        .schema()
        .parse({ includeTotal: "true", limit: "1" });
      const page = counted.page(
        req,
        asked,
        [{ id: "a" }, { id: "b" }],
        (r) => r
      );
      const plain = counted
        .schema()
        .parse({ limit: "1", cursor: page.nextCursor });
      expect(() => counted.window(req, plain)).not.toThrow();
    });
  });
});

describe("memoryPage", () => {
  const people = defineList({
    sortFields: { name: "name", addedAt: "addedAt" },
    defaultSort: "name",
    defaultDir: "asc",
    nullable: ["name"],
    total: true,
    filters: {
      name: textFilter(["equals", "contains", "startsWith"]),
      type: enumFilter(["user", "group"]),
      addedAt: timeFilter(),
    },
  });
  const at = { baseUrl: "/v1/people", path: "/" };
  // Ties, NULLs and case on name, so the order must be total.
  const rows = [
    { id: "a", type: "user", name: "bo", addedAt: "2026-01-03T00:00:00.000Z" },
    { id: "b", type: "group", name: null, addedAt: "2026-01-01T00:00:00.000Z" },
    { id: "c", type: "user", name: "Ann", addedAt: "2026-01-05T00:00:00.000Z" },
    { id: "d", type: "user", name: "Bo", addedAt: "2026-01-02T00:00:00.000Z" },
    {
      id: "e",
      type: "group",
      name: "50%",
      addedAt: "2026-01-04T00:00:00.000Z",
    },
    { id: "f", type: "user", name: "Cy", addedAt: "2026-01-06T00:00:00.000Z" },
  ];
  const ids = (q: Record<string, unknown>) =>
    people.memoryPage(at, people.schema().parse(q), rows, (r) => r.id).data;

  it("orders by the sort, text ignoring case, NULLs last ascending, then by id", () => {
    expect(ids({})).toEqual(["e", "c", "d", "a", "f", "b"]);
    expect(ids({ sortDir: "desc" })).toEqual(["b", "f", "a", "d", "c", "e"]);
    expect(ids({ sort: "addedAt" })).toEqual(["b", "d", "a", "e", "c", "f"]);
  });

  it("filters on the rows' properties, LIKE wildcards matched literally", () => {
    expect(ids({ "filter[type]": "group" })).toEqual(["e", "b"]);
    expect(
      ids({ "filter[name]": "b", "filter[name_op]": "startsWith" })
    ).toEqual(["d", "a"]);
    expect(
      ids({ "filter[name]": "0%", "filter[name_op]": "contains" })
    ).toEqual(["e"]);
    expect(
      ids({ "filter[addedAt_gte]": "2026-01-04T00:00:00Z", sort: "addedAt" })
    ).toEqual(["e", "c", "f"]);
  });

  it.each(["asc", "desc"] as const)(
    "reads every row once %s, then the same pages back, with the total",
    (sortDir) => {
      const read = (cursor?: string) =>
        people.memoryPage(
          at,
          people.schema().parse({
            limit: "2",
            sortDir,
            includeTotal: "true",
            ...(cursor && { cursor }),
          }),
          rows,
          (r) => r.id
        );
      const forward = [read()];
      while (forward.at(-1)!.nextCursor) {
        forward.push(read(forward.at(-1)!.nextCursor!));
      }
      expect(forward.flatMap((p) => p.data)).toEqual(ids({ sortDir }));
      expect(forward.every((p) => p.total === rows.length)).toBe(true);
      const backward = [forward.at(-1)!];
      while (backward.at(-1)!.prevCursor) {
        backward.push(read(backward.at(-1)!.prevCursor!));
      }
      expect(backward.map((p) => p.data).reverse()).toEqual(
        forward.map((p) => p.data)
      );
    }
  );

  it("refuses a cursor read with other filters", () => {
    const first = people.memoryPage(
      at,
      people.schema().parse({ limit: "1" }),
      rows,
      (r) => r.id
    );
    const query = people.schema().parse({
      limit: "1",
      cursor: first.nextCursor,
      "filter[type]": "user",
    });
    expect(() => people.memoryPage(at, query, rows, (r) => r.id)).toThrow(
      expect.objectContaining({ code: "invalid_cursor" })
    );
  });
});
