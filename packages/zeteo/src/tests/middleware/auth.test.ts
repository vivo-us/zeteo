// @module-tag int
// @module-tag platform
// @module-tag security
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeTereo, stopTereo } from "../../utils/tereo.js";
import { startV1App } from "../support/v1App.js";
import { humanCaller, serviceCaller } from "../support/callers.js";
import { createOrganization } from "../support/tereo.js";
import { fetchJson } from "../support/http.js";
import { Router } from "express";
import {
  SOURCES_READ,
  SOURCES_WRITE,
} from "../../definitions/tereoDeclaration.js";
import {
  authenticate,
  callerOf,
  requirePermission,
} from "../../middleware/auth.js";

// Mounted only here, never in the production app.
const probe = Router();
probe.get("/whoami", authenticate, (req, res) => {
  res.json(callerOf(req));
});
probe.get(
  "/read",
  authenticate,
  requirePermission(SOURCES_READ),
  (_req, res) => {
    res.json({ ok: true });
  }
);
probe.get(
  "/write",
  authenticate,
  requirePermission(SOURCES_WRITE),
  (_req, res) => {
    res.json({ ok: true });
  }
);

describe("authenticate and requirePermission", () => {
  let app: Awaited<ReturnType<typeof startV1App>>;

  beforeAll(async () => {
    await initializeTereo();
    app = await startV1App(probe);
  });
  afterAll(async () => {
    await app.close();
    await stopTereo();
  });

  const get = (path: string, token: string | null) =>
    fetchJson("GET", `${app.url}/v1${path}`, token);

  it("answers 401 unauthorized without a token", async () => {
    const res = await get("/read", null);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("unauthorized");
  });

  it("answers 401 when introspection of the token fails", async () => {
    const res = await get("/read", "not-a-token-of-this-core");
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("unauthorized");
  });

  it("answers 403 forbidden to a token without the permission", async () => {
    const { token } = await serviceCaller();
    const res = await get("/read", token);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden");
  });

  it("answers 403 to a token whose permission does not cover the route", async () => {
    const { token } = await serviceCaller([SOURCES_READ]);
    const res = await get("/write", token);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden");
  });

  it("lets the permission itself through", async () => {
    const { token } = await serviceCaller([SOURCES_READ]);
    expect((await get("/read", token)).status).toBe(200);
  });

  it("lets zeteo.sources.write satisfy zeteo.sources.read", async () => {
    const { token } = await serviceCaller([SOURCES_WRITE]);
    expect((await get("/read", token)).status).toBe(200);
  });

  it("describes a signed-in user from the token", async () => {
    const { token, userId } = await humanCaller([SOURCES_READ]);
    const res = await get("/whoami", token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      userId,
      permissions: [SOURCES_READ],
      isServiceAccount: false,
    });
  });

  it("marks a client's token as a service account's", async () => {
    const { token, userId } = await serviceCaller([SOURCES_READ]);
    const res = await get("/whoami", token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ userId, isServiceAccount: true });
  });

  it("takes the organization from the token's org_id", async () => {
    const org = await createOrganization();
    const { token } = await serviceCaller([], { organizationId: org.id });
    const res = await get("/whoami", token);
    expect(res.body.organizationId).toBe(org.id);
  });
});
