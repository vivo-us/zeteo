// @module-tag int
// @module-tag platform
import { measuresAdmin, sourcesApi } from "../../../../../support/measures.js";
import { auditRows, removeSources } from "../../../../../support/sources.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerSource } from "../../../../../support/grants.js";
import { startV1Routes } from "../../../../../support/v1App.js";
import { prisma } from "../../../../../../utils/db/prisma.js";
import { randomUUID } from "crypto";
import {
  createGroup,
  createUser,
  unique,
} from "../../../../../support/tereo.js";

describe("/v1/sources/:sourceId/measure-editors", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let sourceId: string;
  const api = sourcesApi(() => app.url);
  let admin: string;
  let userId: string;
  let groupId: string;
  const userEmail = `ada-${unique()}@example.com`;

  beforeAll(async () => {
    app = await startV1Routes();
    admin = (await measuresAdmin()).token;
    sourceId = await registerSource(app.url);
    userId = (
      await createUser({
        name: "Ada Editor",
        email: userEmail,
        password: false,
      })
    ).id;
    groupId = (await createGroup({ name: "Analysts" })).id;
  });
  afterAll(async () => {
    await removeSources([sourceId]);
    await app.close();
  });

  it("starts empty", async () => {
    const res = await api("GET", `/${sourceId}/measure-editors`, admin);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [],
      hasMore: false,
      limit: 50,
      nextCursor: null,
      prevCursor: null,
    });
  });

  it("replaces the whole list and answers it with the directory's names", async () => {
    const put = await api("PUT", `/${sourceId}/measure-editors`, admin, {
      principals: [
        { type: "user", id: userId },
        { type: "group", id: groupId },
      ],
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.data).toEqual([
      {
        type: "user",
        id: userId,
        name: "Ada Editor",
        email: userEmail,
        addedAt: expect.any(String),
      },
      {
        type: "group",
        id: groupId,
        name: "Analysts",
        addedAt: expect.any(String),
      },
    ]);

    const replaced = await api("PUT", `/${sourceId}/measure-editors`, admin, {
      principals: [{ type: "group", id: groupId }],
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body.data.map((e: { id: string }) => e.id)).toEqual([
      groupId,
    ]);
    const rows = await prisma.measureEditor.findMany({ where: { sourceId } });
    expect(rows.map((r) => r.principalId)).toEqual([groupId]);
  });

  it("records who was added and who removed", async () => {
    await api("PUT", `/${sourceId}/measure-editors`, admin, {
      principals: [{ type: "user", id: userId }],
    });
    const entries = (await auditRows(sourceId)).filter(
      (r) => r.payload.metadata?.event === "zeteo.measure_editors.updated"
    );
    expect(entries.at(-1)!.payload.metadata).toMatchObject({
      added: [{ type: "user", id: userId }],
      removed: [{ type: "group", id: groupId }],
    });
  });

  it("refuses a principal listed twice with 400", async () => {
    const res = await api("PUT", `/${sourceId}/measure-editors`, admin, {
      principals: [
        { type: "user", id: userId },
        { type: "user", id: userId },
      ],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_request");
  });

  it("answers 404 for a source that does not exist", async () => {
    const res = await api("GET", `/${randomUUID()}/measure-editors`, admin);
    expect(res.status).toBe(404);
  });
});
