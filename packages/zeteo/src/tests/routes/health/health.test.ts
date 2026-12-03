// @module-tag int
// @module-tag platform
import { BASE_URL, fetchJson } from "../../support/http.js";
import { describe, expect, it } from "vitest";

describe("GET /health/live", () => {
  it("answers 200 with status ok, with no token", async () => {
    const { status, body } = await fetchJson(
      "GET",
      `${BASE_URL}/health/live`,
      null
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "ok" });
  });
});

describe("GET /health/ready", () => {
  it("answers 200 with status ok while the server runs", async () => {
    const { status, body } = await fetchJson(
      "GET",
      `${BASE_URL}/health/ready`,
      null
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "ok" });
  });
});

describe("GET /health", () => {
  it("is gone: the probes are /health/live and /health/ready", async () => {
    const { status } = await fetchJson("GET", `${BASE_URL}/health`, null);
    expect(status).toBe(404);
  });
});
