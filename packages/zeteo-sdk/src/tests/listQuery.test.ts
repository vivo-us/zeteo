import { describe, expect, it } from "vitest";
import { listQuery } from "../listQuery.js";

describe("listQuery", () => {
  it("is empty without options", () => {
    expect(listQuery()).toEqual({});
    expect(listQuery({ filter: undefined, limit: undefined })).toEqual({});
  });

  it("passes paging, order and flags through", () => {
    expect(
      listQuery({
        limit: 5,
        cursor: "c",
        sort: "name",
        sortDir: "desc",
        includeTotal: true,
        scope: "all",
      })
    ).toEqual({
      limit: 5,
      cursor: "c",
      sort: "name",
      sortDir: "desc",
      includeTotal: true,
      scope: "all",
    });
  });

  it("sends a bare value as equals and an array as in", () => {
    expect(
      listQuery({ filter: { userId: "u1", sourceId: ["a", "b"] } })
    ).toEqual({
      "filter[userId]": "u1",
      "filter[sourceId]": "a,b",
      "filter[sourceId_op]": "in",
    });
  });

  it("puts a named operator in filter[<field>_op]", () => {
    expect(
      listQuery({
        filter: { name: { contains: "sal" }, id: { in: ["a", "b"] } },
      })
    ).toEqual({
      "filter[name]": "sal",
      "filter[name_op]": "contains",
      "filter[id]": "a,b",
      "filter[id_op]": "in",
    });
  });

  it("puts a range operator in the key, so a field can have two bounds", () => {
    expect(
      listQuery({
        filter: { createdAt: { gte: "2026-01-01", lt: "2026-02-01" } },
      })
    ).toEqual({
      "filter[createdAt_gte]": "2026-01-01",
      "filter[createdAt_lt]": "2026-02-01",
    });
  });

  it("skips undefined values", () => {
    expect(
      listQuery({ filter: { name: undefined, a: { gt: undefined } } })
    ).toEqual({});
  });
});
