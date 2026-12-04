// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { redis } from "../../utils/redis.js";
import {
  announce,
  onInvalidate,
  startInvalidations,
  stopInvalidations,
} from "../../utils/invalidation.js";

beforeAll(() => startInvalidations());
afterAll(() => stopInvalidations());

describe("cache invalidations", () => {
  it("drops this pod's copy when another pod announces a change", async () => {
    const drop = vi.fn();
    onInvalidate("calendar", drop);
    // What another pod's `announce` sends.
    await redis.publish("zeteo:invalidate", "calendar");
    await vi.waitFor(() => expect(drop).toHaveBeenCalled());
  });

  it("drops its own copy at once when it announces", async () => {
    const drop = vi.fn();
    onInvalidate("calendar", drop);
    await announce("calendar");
    expect(drop).toHaveBeenCalled();
  });
});
