// @module-tag int
// @module-tag platform
import { serviceCaller, humanCaller } from "../../../../../support/callers.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../../../../support/sources.js";
import { startV1Routes } from "../../../../../support/v1App.js";
import { createGroup } from "../../../../../support/tereo.js";
import { ENGINES } from "../../../../../support/engines.js";
import {
  DATA_READ,
  MEASURES_WRITE,
  UPLOADS_WRITE,
} from "../../../../../../definitions/tereoDeclaration.js";
import {
  measureBody,
  measuresAdmin,
  measureUser,
  setEditors,
  sourcesApi,
} from "../../../../../support/measures.js";
import {
  grantTo,
  seedQuerySource,
  type SeededSource,
} from "../../../../../support/queries.js";
import {
  createUploadSource,
  csvOf,
  removeUploadSourcesOf,
} from "../../../../../support/uploads.js";

describe("/v1/sources/:sourceId/measures: who may change them", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let source: SeededSource;
  const api = sourcesApi(() => app.url);
  let listed: Awaited<ReturnType<typeof measureUser>>;
  let unlisted: Awaited<ReturnType<typeof measureUser>>;
  let grouped: Awaited<ReturnType<typeof measureUser>>;
  let groupId: string;
  const owners: string[] = [];

  const owner = async () => {
    const caller = await serviceCaller([
      UPLOADS_WRITE,
      DATA_READ,
      MEASURES_WRITE,
    ]);
    owners.push(caller.userId);
    return { id: caller.userId, token: caller.token };
  };

  beforeAll(async () => {
    app = await startV1Routes();
    listed = await measureUser();
    unlisted = await measureUser();
    const human = await humanCaller([DATA_READ, MEASURES_WRITE]);
    grouped = {
      id: human.userId,
      principal: { type: "user" as const, id: human.userId },
      token: human.token,
      reissue: async () => human.token,
    };
    groupId = (await createGroup({ members: [human.userId] })).id;
    source = await seedQuerySource(ENGINES[0]!, {}, "measures");
    for (const who of [
      listed.principal,
      unlisted.principal,
      grouped.principal,
    ]) {
      await grantTo(who, source.tables.orders!, "all");
    }
    await setEditors(app.url, source.id, [
      listed.principal,
      { type: "group", id: groupId },
    ]);
  });
  afterAll(async () => {
    await removeUploadSourcesOf(owners);
    await removeSources([source.id]);
    await app.close();
  });

  it("tells a caller of measure-access whether they may edit and manage editors", async () => {
    const flags = async (token: string) => {
      const res = await api("GET", `/${source.id}/measure-access`, token);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return [res.body.canEdit, res.body.canManageEditors];
    };
    expect(await flags(listed.token)).toEqual([true, false]);
    expect(await flags(grouped.token)).toEqual([true, false]);
    expect(await flags(unlisted.token)).toEqual([false, false]);
    expect(await flags(await listed.reissue([DATA_READ]))).toEqual([
      false,
      false,
    ]);
    // An admin who is not listed manages the editors but cannot edit.
    expect(await flags((await measuresAdmin()).token)).toEqual([false, true]);
  });

  it("answers measure-access with the 404 the measures list gives a caller with nothing of the source", async () => {
    const stranger = await serviceCaller([DATA_READ]);
    for (const path of ["measures", "measure-access"]) {
      const res = await api("GET", `/${source.id}/${path}`, stranger.token);
      expect(res.status, path).toBe(404);
    }
  });

  it("tells no one they may edit or manage editors once the source is archived", async () => {
    const archived = await seedQuerySource(ENGINES[0]!, {}, "measures");
    try {
      await setEditors(app.url, archived.id, [listed.principal]);
      const archive = await api(
        "POST",
        `/${archived.id}/archive`,
        (await measuresAdmin()).token
      );
      expect(archive.status).toBe(204);
      for (const token of [listed.token, (await measuresAdmin()).token]) {
        const res = await api("GET", `/${archived.id}/measure-access`, token);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body.canEdit).toBe(false);
        expect(res.body.canManageEditors).toBe(false);
      }
    } finally {
      await removeSources([archived.id]);
    }
  });

  it("refuses a zeteo_user who is not listed with 403", async () => {
    const res = await api(
      "POST",
      `/${source.id}/measures`,
      unlisted.token,
      measureBody("unlisted_sum", { sum: "total" })
    );
    expect(res.status).toBe(403);
  });

  it("refuses an admin who is not listed with 403", async () => {
    const res = await api(
      "POST",
      `/${source.id}/measures`,
      (await measuresAdmin()).token,
      measureBody("admin_sum", { sum: "total" })
    );
    expect(res.status).toBe(403);
  });

  it("lets a user listed through a group create a measure", async () => {
    const res = await api(
      "POST",
      `/${source.id}/measures`,
      grouped.token,
      measureBody("grouped_sum", { sum: "total" })
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });

  it("refuses a listed user without zeteo.measures.write", async () => {
    const res = await api(
      "POST",
      `/${source.id}/measures`,
      await listed.reissue([DATA_READ]),
      measureBody("no_write", { sum: "total" })
    );
    expect(res.status).toBe(403);
  });

  it("refuses a change or delete by a user who is not listed with 403", async () => {
    const created = await api(
      "POST",
      `/${source.id}/measures`,
      listed.token,
      measureBody("listed_sum", { sum: "total" })
    );
    const path = `/${source.id}/measures/${created.body.id}`;
    expect(
      (await api("PATCH", path, unlisted.token, { description: "x" })).status
    ).toBe(403);
    expect((await api("DELETE", path, unlisted.token)).status).toBe(403);
  });

  it("lets an upload source's owner create measures, and no other owner", async () => {
    const me = await owner();
    const upload = await createUploadSource(
      app.url,
      me.token,
      me.id,
      csvOf(
        ["id", "amount"],
        [
          ["1", "10"],
          ["2", "32"],
        ]
      )
    );
    const created = await api("POST", `/${upload.id}/measures`, me.token, {
      ...measureBody("amount_sum", { sum: "amount" }),
      table: "data",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);

    // Another owner may not.
    const other = await owner();
    const refused = await api("POST", `/${upload.id}/measures`, other.token, {
      ...measureBody("other_sum", { sum: "amount" }),
      table: "data",
    });
    expect(refused.status).toBe(403);
  });
});
