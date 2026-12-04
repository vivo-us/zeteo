// @module-tag int
// @module-tag platform
import { postQuery, removeRunsOf } from "../../../../../support/queries.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../../../../support/sources.js";
import { startV1Routes } from "../../../../../support/v1App.js";
import { prisma } from "../../../../../../utils/db/prisma.js";
import { ENGINES } from "../../../../../support/engines.js";
import { randomUUID } from "crypto";
import {
  createMeasures,
  measureBody,
  measuresAdmin,
  measureUser,
  metricBody,
  setEditors,
  sourcesApi,
} from "../../../../../support/measures.js";
import {
  grantTo,
  newQueryUser,
  seedQuerySource,
  type SeededSource,
} from "../../../../../support/queries.js";

const ROAS = { div: [{ measure: "revenue" }, { measure: "spend" }] };

describe("/v1/sources/:sourceId/metrics", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let source: SeededSource;
  let editor: Awaited<ReturnType<typeof measureUser>>;
  let reader: Awaited<ReturnType<typeof newQueryUser>>;
  const api = sourcesApi(() => app.url);

  beforeAll(async () => {
    app = await startV1Routes();
    editor = await measureUser();
    reader = await newQueryUser();
    source = await seedQuerySource(ENGINES[0]!, {}, "metrics");
    for (const who of [editor.principal, reader.principal]) {
      for (const table of ["orders", "ad_spend"]) {
        await grantTo(who, source.tables[table]!, "all");
      }
    }
    await setEditors(app.url, source.id, [editor.principal]);
    await createMeasures(app.url, source.id, editor.token, [
      {
        ...measureBody("revenue", { sum: "total" }),
        dateColumn: "created_at",
      },
      {
        ...measureBody("spend", { sum: "cost" }),
        table: "ad_spend",
        dateColumn: "day",
      },
    ]);
  });
  afterAll(async () => {
    await removeRunsOf([editor.id, reader.id]);
    await removeSources([source.id]);
    await app.close();
  });

  it("creates a metric and answers its view", async () => {
    const res = await api(
      "POST",
      `/${source.id}/metrics`,
      editor.token,
      metricBody("roas", ROAS)
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      name: "roas",
      description: "The roas",
      formula: ROAS,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      usable: true,
      usedBy: { savedQueries: 0, panels: 0 },
    });
    const row = await prisma.metric.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(row.sourceId).toBe(source.id);
    expect(row.createdBy).toBe(editor.id);
  });

  it("lists the metrics a reader may use in full, without usedBy", async () => {
    const res = await api("GET", `/${source.id}/metrics`, reader.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ hasMore: false, nextCursor: null });
    expect(
      (await api("GET", `/${source.id}/measure-access`, reader.token)).body
    ).toEqual({ canEdit: false, canManageEditors: false });
    const roas = res.body.data.find((m: { name: string }) => m.name === "roas");
    expect(roas).toMatchObject({ formula: ROAS, usable: true });
    expect(roas).not.toHaveProperty("usedBy");
    expect(roas).not.toHaveProperty("broken");
  });

  it("lists every metric to an admin with usedBy and broken, and lets an editor edit", async () => {
    const admin = await api(
      "GET",
      `/${source.id}/metrics`,
      (await measuresAdmin()).token
    );
    expect(admin.status).toBe(200);
    for (const item of admin.body.data) {
      expect(item).toMatchObject({
        usedBy: { savedQueries: 0, panels: 0 },
        broken: null,
      });
    }
    const own = await api("GET", `/${source.id}/measure-access`, editor.token);
    expect(own.body.canEdit).toBe(true);
  });

  it("lets a metric query use a new metric at once", async () => {
    await api(
      "POST",
      `/${source.id}/metrics`,
      editor.token,
      metricBody("double_revenue", { mul: [{ measure: "revenue" }, 2] })
    );
    const res = await postQuery(
      reader.token,
      { source: source.slug, metrics: ["double_revenue", "revenue"] },
      app.url
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [doubled, revenue] = res.body.rows[0];
    expect(Number(doubled)).toBeCloseTo(Number(revenue) * 2, 2);
  });

  it("saves a metric over businessDaysInPeriod, which runs only with a bucket or a range", async () => {
    const created = await api(
      "POST",
      `/${source.id}/metrics`,
      editor.token,
      metricBody("revenue_per_business_day", {
        div: [{ measure: "revenue" }, { businessDaysInPeriod: true }],
      })
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const listed = await api(
      "GET",
      `/${source.id}/metrics`,
      (await measuresAdmin()).token
    );
    expect(
      listed.body.data.find(
        (m: { name: string }) => m.name === "revenue_per_business_day"
      )
    ).toMatchObject({ broken: null });
    const bucketed = await postQuery(
      reader.token,
      {
        source: source.slug,
        metrics: ["revenue_per_business_day"],
        bucket: "month",
      },
      app.url
    );
    expect(bucketed.status, JSON.stringify(bucketed.body)).toBe(200);
    const plain = await postQuery(
      reader.token,
      { source: source.slug, metrics: ["revenue_per_business_day"] },
      app.url
    );
    expect(plain.status).toBe(422);
    expect(plain.body.error).toBe("invalid_operator");
  });

  it("counts the saved queries asking for a metric", async () => {
    const created = await api(
      "POST",
      `/${source.id}/metrics`,
      editor.token,
      metricBody("used_metric", { add: [{ measure: "revenue" }, 1] })
    );
    await prisma.savedQuery.create({
      data: {
        ownerId: editor.id,
        createdBy: editor.id,
        updatedBy: editor.id,
        sourceId: source.id,
        name: `uses ${randomUUID().slice(0, 8)}`,
        query: {
          source: source.slug,
          metrics: ["used_metric"],
          bucket: "month",
        },
      },
    });
    const res = await api(
      "GET",
      `/${source.id}/metrics/${created.body.id}`,
      editor.token
    );
    expect(res.body.usedBy).toEqual({ savedQueries: 1, panels: 0 });
    // A measure asked for by name in a metric query is used by it too.
    await prisma.savedQuery.create({
      data: {
        ownerId: editor.id,
        createdBy: editor.id,
        updatedBy: editor.id,
        sourceId: source.id,
        name: `uses ${randomUUID().slice(0, 8)}`,
        query: { source: source.slug, metrics: ["spend"] },
      },
    });
    const measures = await api("GET", `/${source.id}/measures`, editor.token);
    const usedBy = Object.fromEntries(
      measures.body.data.map((m: { name: string; usedBy: unknown }) => [
        m.name,
        m.usedBy,
      ])
    );
    expect(usedBy).toEqual({
      revenue: { savedQueries: 0, panels: 0 },
      spend: { savedQueries: 1, panels: 0 },
    });
  });

  it("refuses a name a metric or a measure has with 409", async () => {
    for (const name of ["roas", "spend"]) {
      const res = await api(
        "POST",
        `/${source.id}/metrics`,
        editor.token,
        metricBody(name, { measure: "revenue" })
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("measure_name_taken");
    }
  });

  it("answers 400 with the service's error shape for a bad body", async () => {
    const res = await api(
      "POST",
      `/${source.id}/metrics`,
      editor.token,
      metricBody("Bad Name", { measure: "revenue" })
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_request");
    expect(res.body.error_description).toMatch(/name/);
  });

  it("answers 404 for a source that does not exist", async () => {
    const res = await api(
      "GET",
      `/${randomUUID()}/metrics`,
      (await measuresAdmin()).token
    );
    expect(res.status).toBe(404);
  });
});
