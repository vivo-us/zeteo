// @module-tag unit
// @module-tag platform
import { liveness, readiness, setDraining } from "../../utils/health.js";
import { afterEach, describe, expect, it } from "vitest";

describe("health", () => {
  afterEach(() => setDraining(false));

  it("is ready and live by default", () => {
    expect(readiness().status).toBe("ok");
    expect(liveness().status).toBe("ok");
  });

  it("stops being ready while draining, and stays live", () => {
    setDraining(true);
    expect(readiness().status).toBe("draining");
    expect(liveness().status).toBe("ok");
  });
});
