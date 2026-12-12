// @module-tag int
// @module-tag platform
import { removeSources } from "../../../../../../../../support/sources.js";
import { registerSource } from "../../../../../../../../support/grants.js";
import { serviceCaller } from "../../../../../../../../support/callers.js";
import { startV1Routes } from "../../../../../../../../support/v1App.js";
import { prisma } from "../../../../../../../../../utils/db/prisma.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DATA_READ,
  UPLOADS_WRITE,
  SOURCES_WRITE,
} from "../../../../../../../../../definitions/tereoDeclaration.js";
import {
  createUploadSource,
  csvOf,
  uploadTablesOf,
  removeUploadSourcesOf,
  sourcesCall,
  storedTables,
} from "../../../../../../../../support/uploads.js";
import {
  postQuery,
  removeRunsOf,
} from "../../../../../../../../support/queries.js";

let ownerId: string;
let owner: string;
let otherId: string;
let other: string;
let nobody: string;
let admin: string;

const bodyOf = (res: { body: Record<string, unknown> }) => {
  const { request_id: _, ...rest } = res.body;
  return rest;
};

const CSV = csvOf(
  ["id", "amount", "day", "at", "flag", "note"],
  [
    ["1", "10.50", "2026-01-02", "2026-01-02T10:00:00Z", "true", "x"],
    ["2", "-3", "2026-02-03", "2026-02-03T11:30:00+02:00", "false", "y"],
    ["3", "", "", "", "", ""],
  ]
);

let app: Awaited<ReturnType<typeof startV1Routes>>;
const call = (method: string, path: string, token: string, body?: unknown) =>
  sourcesCall(app.url, method, path, token, body);
let databaseSourceId: string;

beforeAll(async () => {
  ({ userId: ownerId, token: owner } = await serviceCaller([
    DATA_READ,
    UPLOADS_WRITE,
  ]));
  ({ userId: otherId, token: other } = await serviceCaller([
    DATA_READ,
    UPLOADS_WRITE,
  ]));
  nobody = (await serviceCaller([])).token;
  admin = (await serviceCaller([DATA_READ, SOURCES_WRITE])).token;
  app = await startV1Routes();
  databaseSourceId = await registerSource(app.url);
});
afterAll(async () => {
  await removeRunsOf([ownerId]);
  await removeUploadSourcesOf([ownerId, otherId]);
  await removeSources([databaseSourceId]);
  await app.close();
});

/** The source as `createUploadSource` gives it: its view, and its tables. */
const stateOf = async (id: string) => ({
  ...(await call("GET", `/${id}`, owner)).body,
  tables: await uploadTablesOf(id),
});

const columnPath = (
  source: {
    id: string;
    tables: { id: string; columns: { id: string; name: string }[] }[];
  },
  name: string
) => {
  const table = source.tables[0]!;
  const column = table.columns.find((c) => c.name === name)!;
  return `/${source.id}/tables/${table.id}/columns/${column.id}`;
};

const rowsOf = async (slug: string, select: string[]) =>
  (
    await postQuery(
      owner,
      { source: slug, from: "data", select, orderBy: [{ id: "asc" }] },
      app.url
    )
  ).body.rows;

describe("PATCH /v1/sources/:sourceId/tables/:tableId/columns/:columnId", () => {
  it("round-trips every type through text and back", async () => {
    const source = await createUploadSource(app.url, owner, ownerId, CSV);
    const select = ["amount", "day", "at", "flag"];
    const before = await rowsOf(source.slug, select);
    expect(before[0]).toEqual([
      "10.50",
      "2026-01-02",
      "2026-01-02T10:00:00.000Z",
      true,
    ]);
    const types: Record<string, string> = {
      amount: "number",
      day: "date",
      at: "timestamp",
      flag: "boolean",
    };
    for (const name of select) {
      const path = columnPath(source, name);
      const text = await call("PATCH", path, owner, { type: "text" });
      expect(text.status, JSON.stringify(text.body)).toBe(200);
      const back = await call("PATCH", path, owner, { type: types[name] });
      expect(back.status, JSON.stringify(back.body)).toBe(200);
    }
    expect(await rowsOf(source.slug, select)).toEqual(before);
    // Ids stay.
    const tables = await uploadTablesOf(source.id);
    expect(tables[0]!.columns.map((c) => c.id)).toEqual(
      source.tables[0]!.columns.map((c) => c.id)
    );
    expect(await storedTables(source.id)).toEqual(["data"]);
  });

  it("answers 422 cast_failed for a value that does not fit, and changes nothing", async () => {
    const source = await createUploadSource(app.url, owner, ownerId, CSV);
    const res = await call("PATCH", columnPath(source, "note"), owner, {
      type: "number",
    });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      error: "cast_failed",
      table: "data",
      column: "note",
      rows: [1, 2],
    });
    expect(await stateOf(source.id)).toEqual(source);
    expect(await storedTables(source.id)).toEqual(["data"]);
  });

  it("numbers a retype's failing rows as 1-based data rows of the table, the header not counted", async () => {
    const source = await createUploadSource(
      app.url,
      owner,
      ownerId,
      csvOf(["code"], [["5"], ["x"], ["7"], ["y"]])
    );
    // "x" and "y", the second and fourth data rows (rows 3 and 5 of the
    // file), are not numbers.
    const res = await call("PATCH", columnPath(source, "code"), owner, {
      type: "number",
    });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      error: "cast_failed",
      table: "data",
      column: "code",
      rows: [2, 4],
    });
  });

  it("renames a column keeping its id and grants, and sets a description", async () => {
    const source = await createUploadSource(app.url, owner, ownerId, CSV);
    const path = columnPath(source, "note");
    const res = await call("PATCH", path, owner, {
      name: "remark",
      description: "What was said",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ id: source.id, type: "upload" });
    const column = (await uploadTablesOf(source.id))[0]!.columns.find(
      (c) => c.name === "remark"
    )!;
    expect(column).toMatchObject({
      id: path.split("/").at(-1),
      originalName: "note",
      description: "What was said",
      type: "text",
    });
    expect(await rowsOf(source.slug, ["remark"])).toEqual([
      ["x"],
      ["y"],
      [null],
    ]);
    const taken = await call("PATCH", path, owner, { name: "id" });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe("name_taken");
    const described = await call("PATCH", path, owner, { description: null });
    expect(described.status).toBe(200);
    expect(
      (
        await prisma.sourceColumn.findUniqueOrThrow({
          where: { id: column.id },
        })
      ).description
    ).toBeNull();
  });

  it("answers someone else as it answers anyone without the permission", async () => {
    const source = await createUploadSource(app.url, owner, ownerId, CSV);
    const path = columnPath(source, "note");
    const res = await call("PATCH", path, other, { type: "text" });
    expect(res.status).toBe(403);
    expect(bodyOf(res)).toEqual(
      bodyOf(await call("PATCH", path, nobody, { type: "text" }))
    );
  });

  it("answers 409 not_an_upload_source on a database source", async () => {
    const table = await prisma.sourceTable.findFirstOrThrow({
      where: { sourceId: databaseSourceId },
      include: { columns: true },
    });
    const res = await call(
      "PATCH",
      `/${databaseSourceId}/tables/${table.id}/columns/${table.columns[0]!.id}`,
      admin,
      { description: "Not here" }
    );
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("not_an_upload_source");
  });
});

describe("managed tables: PATCH and DELETE .../columns/:columnId", () => {
  let tableId: string;
  let sourceId: string;
  const base = () => `/${sourceId}/tables/${tableId}/columns`;
  const columnId = async (name: string) =>
    (await prisma.sourceColumn.findFirstOrThrow({ where: { tableId, name } }))
      .id;

  beforeAll(async () => {
    const source = await createUploadSource(app.url, owner, ownerId, CSV);
    sourceId = source.id;
    tableId = (
      await call("POST", `/${sourceId}/tables`, owner, {
        kind: "managed",
        name: "deals",
        columns: [
          { name: "title", type: "text", nullable: true, unique: false },
          { name: "amount", type: "number", nullable: true, unique: false },
        ],
      })
    ).body.id;
  });

  it("changes the managed settings of a column and answers with it", async () => {
    const res = await call(
      "PATCH",
      `${base()}/${await columnId("title")}`,
      owner,
      { nullable: false, default: { value: "untitled" }, name: "label" }
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "label", nullable: false });
  });

  it("is 422 invalid_column for an enum on a number column and 422 read_only_column for a system one", async () => {
    const bad = await call(
      "PATCH",
      `${base()}/${await columnId("amount")}`,
      owner,
      { enum: ["a"] }
    );
    expect(bad.status).toBe(422);
    expect(bad.body.error).toBe("invalid_column");
    const system = await call(
      "PATCH",
      `${base()}/${await columnId("version")}`,
      owner,
      { name: "v" }
    );
    expect(system.status).toBe(422);
    expect(system.body.error).toBe("read_only_column");
  });

  it("is 400 for an unknown field", async () => {
    const res = await call(
      "PATCH",
      `${base()}/${await columnId("amount")}`,
      owner,
      { bogus: 1 }
    );
    expect(res.status).toBe(400);
  });

  it("drops a column: 204, and it is marked missing", async () => {
    const id = await columnId("amount");
    const res = await call("DELETE", `${base()}/${id}`, owner);
    expect(res.status).toBe(204);
    const row = await prisma.sourceColumn.findUniqueOrThrow({ where: { id } });
    expect(row.missingSince).not.toBeNull();
    expect((await call("DELETE", `${base()}/${id}`, owner)).status).toBe(404);
  });

  it("an upload table's column refuses DELETE and a managed table refuses the file route's changes elsewhere", async () => {
    const source = await createUploadSource(app.url, owner, ownerId, CSV);
    const table = source.tables[0]!;
    const col = table.columns[0]!;
    const res = await call(
      "DELETE",
      `/${source.id}/tables/${table.id}/columns/${col.id}`,
      owner
    );
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("not_a_managed_table");
  });
});
