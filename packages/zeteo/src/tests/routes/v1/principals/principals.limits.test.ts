// @module-tag int
// @module-tag platform
import { SEARCH_LIMIT_PER_MINUTE } from "../../../../principals/searchRateLimit.js";
import { GRANTS_READ } from "../../../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceCaller } from "../../../support/callers.js";
import { startV1Routes } from "../../../support/v1App.js";
import { absentId } from "../../../support/tereo.js";
import { fetchJson } from "../../../support/http.js";

describe("/v1/principals rate limit", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;

  const search = (token: string) =>
    fetchJson(
      "GET",
      `${app.url}/v1/principals?filter[type]=user&filter[name]=nobody&filter[name_op]=contains`,
      token
    );

  beforeAll(async () => {
    app = await startV1Routes();
  });
  afterAll(() => app.close());

  it("limits one caller's searches to 60 a minute, with Retry-After", async () => {
    expect(SEARCH_LIMIT_PER_MINUTE).toBe(60);
    const token = (await serviceCaller([GRANTS_READ])).token;
    for (let i = 0; i < SEARCH_LIMIT_PER_MINUTE; i++) {
      expect((await search(token)).status).toBe(200);
    }
    const res = await fetch(
      `${app.url}/v1/principals?filter[type]=user&filter[name]=nobody&filter[name_op]=contains`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe(
      "too_many_requests"
    );
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);

    const other = await search((await serviceCaller([GRANTS_READ])).token);
    expect(other.status).toBe(200);
  });

  it("does not count lookups", async () => {
    const token = (await serviceCaller([GRANTS_READ])).token;
    for (let i = 0; i < SEARCH_LIMIT_PER_MINUTE + 5; i++) {
      const res = await fetchJson(
        "POST",
        `${app.url}/v1/principals/lookup`,
        token,
        { principals: [{ type: "user", id: absentId() }] }
      );
      expect(res.status).toBe(200);
    }
    expect((await search(token)).status).toBe(200);
  });
});
