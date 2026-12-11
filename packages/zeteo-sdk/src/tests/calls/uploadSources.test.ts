import { useStubbedClient } from "../support/callContext.js";
import type { Source } from "../../types/sources.js";
import { describe, expect, it } from "vitest";

const ID = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

const source: Source = {
  id: ID,
  slug: "people",
  name: "People",
  description: "",
  type: "upload",
  ownerId: USER,
  settings: null,
  schemas: ["zu_11111111111141118111111111111111"],
  timeoutMs: 30000,
  rowCap: 50000,
  maxJoins: 4,
  exportEnabled: false,
  exportRowCap: 0,
  queryConcurrency: 5,
  exportConcurrency: 2,
  writableLoginAllowed: false,
  status: "active",
  lastRefreshedAt: null,
  sizeBytes: 10,
  sizeMeasuredAt: null,
  writesBlockedAt: null,
  shareCount: 0,
  createdAt: "2026-11-17T10:00:00.000Z",
  archivedAt: null,
};

describe("upload sources", () => {
  const t = useStubbedClient();

  it("sources.list sends the owner and type filters", async () => {
    t.stub.respond(() => ({ body: { data: [source], nextCursor: null } }));
    const out = await t.client.sources.list({
      mine: true,
      filter: { type: "upload" },
    });
    expect(out.data).toEqual([source]);
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/v1/sources",
    });
    expect(t.stub.requests.at(-1)?.query).toMatchObject({
      mine: "true",
      "filter[type]": "upload",
    });
  });

  it("sources.create sends an upload source's body to POST /v1/sources", async () => {
    t.stub.respond(() => ({ status: 201, body: source }));
    const body = {
      type: "upload" as const,
      stagingId: USER,
      name: "People",
      tables: [{ key: "csv" }],
    };
    expect(await t.client.sources.create(body)).toEqual(source);
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/v1/sources",
      body,
    });
  });

  it("uploads.create sends multipart to /v1/uploads", async () => {
    t.stub.respond(() => ({
      status: 201,
      body: { stagingId: ID, expiresAt: "x", tables: [] },
    }));
    const out = await t.client.uploads.create(
      new Blob(["a,b\n1,2\n"]),
      "a.csv"
    );
    expect(out.stagingId).toBe(ID);
    const req = t.stub.requests.at(-1)!;
    expect(req).toMatchObject({ method: "POST", path: "/v1/uploads" });
    expect(String(req.headers["content-type"])).toContain(
      "multipart/form-data"
    );
    expect(JSON.stringify(req.body)).toContain("a.csv");
  });

  it("uploads.discard, sources.delete and sources.removeTable answer 204", async () => {
    t.stub.respond(() => ({ status: 204 }));
    await expect(t.client.uploads.discard(ID)).resolves.toBeUndefined();
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: `/v1/uploads/${ID}`,
    });
    await expect(t.client.sources.delete(ID)).resolves.toBeUndefined();
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: `/v1/sources/${ID}`,
    });
    await expect(
      t.client.sources.removeTable(ID, USER)
    ).resolves.toBeUndefined();
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: `/v1/sources/${ID}/tables/${USER}`,
    });
  });

  it("uploads.fromLink posts to /v1/uploads/links", async () => {
    t.stub.respond(() => ({
      status: 201,
      body: {
        stagingId: ID,
        expiresAt: "x",
        tables: [],
        spreadsheet: { id: "abc", title: "Sheet" },
      },
    }));
    const out = await t.client.uploads.fromLink({ url: "https://x/abc" });
    expect(out.spreadsheet).toEqual({ id: "abc", title: "Sheet" });
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/v1/uploads/links",
      body: { url: "https://x/abc" },
    });
    await t.client.uploads.fromLink({ sourceId: ID, url: "https://x/abc" });
    expect(t.stub.requests.at(-1)?.body).toEqual({
      sourceId: ID,
      url: "https://x/abc",
    });
  });

  it("connections.google.get and put use /v1/connections/google", async () => {
    const connection = {
      provider: "google",
      serviceAccountEmail: "z@p.iam.gserviceaccount.com",
      updatedAt: "2026-11-18T10:00:00.000Z",
      updatedBy: USER,
    };
    t.stub.respond(() => ({ body: connection }));
    expect(await t.client.connections.google.get()).toEqual({
      ...connection,
      version: "",
    });
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/v1/connections/google",
    });
    expect(
      await t.client.connections.google.put({
        serviceAccountKey: { client_email: "z@p" },
      })
    ).toEqual({ ...connection, version: "" });
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "PUT",
      path: "/v1/connections/google",
      body: { serviceAccountKey: { client_email: "z@p" } },
    });
  });

  it("sources.create takes a Sheets staging as an upload source and refresh returns a sync summary", async () => {
    t.stub.respond(() => ({ status: 201, body: source }));
    await t.client.sources.create({
      type: "upload",
      stagingId: ID,
      name: "Budget",
      tables: [{ key: "sheet:Q1" }],
      syncIntervalMinutes: 30,
    });
    expect(t.stub.requests.at(-1)?.body).toMatchObject({
      type: "upload",
      syncIntervalMinutes: 30,
    });
    const summary = {
      syncedAt: "2026-11-18T10:00:00.000Z",
      tables: [
        { id: ID, name: "q1", rowCount: 3, missing: false, error: null },
      ],
    };
    t.stub.respond(() => ({ body: summary }));
    const out = await t.client.sources.refresh(ID);
    expect("syncedAt" in out && out.syncedAt).toBe(summary.syncedAt);
  });

  const merged = {
    name: "all_years",
    labelColumn: "year",
    members: [
      { tableId: ID, label: "2025" },
      { tableId: USER, label: "2026" },
    ],
    columns: [{ name: "amount", fromName: "amount", include: true }],
  };

  it("sources.createMergedTable posts the definition", async () => {
    t.stub.respond(() => ({ status: 201, body: { id: ID } }));
    await t.client.sources.createMergedTable(ID, merged);
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "POST",
      path: `/v1/sources/${ID}/merged-tables`,
      body: merged,
    });
  });

  it("sources.updateMergedTable puts the definition", async () => {
    t.stub.respond(() => ({ body: { id: USER } }));
    await t.client.sources.updateMergedTable(ID, USER, merged);
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "PUT",
      path: `/v1/sources/${ID}/tables/${USER}/merged`,
      body: merged,
    });
  });

  it("sources.mergedColumns sends each member", async () => {
    t.stub.respond(() => ({ body: { columns: [], labels: {} } }));
    const out = await t.client.sources.mergedColumns(ID, [ID, USER]);
    expect(out.labels).toEqual({});
    const req = t.stub.requests.at(-1)!;
    expect(req).toMatchObject({
      method: "GET",
      path: `/v1/sources/${ID}/merged-tables/columns`,
    });
    expect(req.search).toBe(`?member=${ID}&member=${USER}`);
  });
});
