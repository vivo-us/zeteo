// @module-tag int
// @module-tag platform
import { SEARCH_LIMIT_PER_MINUTE } from "../../../../../principals/searchRateLimit.js";
import { GRANTS_READ } from "../../../../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceCaller } from "../../../../support/callers.js";
import { startV1Routes } from "../../../../support/v1App.js";
import { createUser } from "../../../../support/tereo.js";
import { fetchJson } from "../../../../support/http.js";
import {
  listAllPrincipals,
  MAX_DIRECTORY,
} from "../../../../../principals/directory.js";

describe("GET /v1/principals/all limits", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  const list = (token: string) =>
    fetchJson("GET", `${app.url}/v1/principals/all`, token);

  beforeAll(async () => {
    app = await startV1Routes();
  });
  afterAll(() => app.close());

  /** Every page of the directory, 200 at a time. */
  const walk = async (token: string) => {
    const rows: Array<{ id: string }> = [];
    let cursor: string | null = null;
    do {
      const res = await fetchJson(
        "GET",
        `${app.url}/v1/principals/all?limit=200${cursor ? `&cursor=${cursor}` : ""}`,
        token
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      rows.push(...res.body.data);
      cursor = res.body.nextCursor;
    } while (cursor);
    return rows;
  };

  it("lists at most 5000 users, a page at a time", async () => {
    expect(MAX_DIRECTORY).toBe(5000);
    // The cap itself is a parameter: Tereo is not filled to 5000 users here.
    const made = [
      await createUser({ password: false }),
      await createUser({ password: false }),
      await createUser({ password: false }),
    ];
    const capped = await listAllPrincipals(undefined, 2);
    expect(capped.truncated).toBe(true);
    expect(capped.principals.filter((p) => p.type === "user")).toHaveLength(2);
    expect(
      capped.principals.filter((p) => p.type === "group").length
    ).toBeLessThanOrEqual(2);

    const everyone = await walk((await serviceCaller([GRANTS_READ])).token);
    const ids = everyone.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(made.map((u) => u.id)));
    expect(
      everyone.filter((p) => (p as { type?: string }).type === "user").length
    ).toBeLessThanOrEqual(MAX_DIRECTORY);
  });

  it("counts against the caller's searches a minute", async () => {
    const { token } = await serviceCaller([GRANTS_READ]);
    for (let i = 0; i < SEARCH_LIMIT_PER_MINUTE; i++) {
      expect((await list(token)).status).toBe(200);
    }
    const res = await list(token);
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("too_many_requests");
  });
});
