import type { PanelRun } from "@/features/dashboards/api/useRunDashboard";
import { freshnessOf, OUT_OF_STEP_MS } from "./freshness";
import { describe, expect, it } from "vitest";

const at = (minutes: number) =>
  new Date(Date.UTC(2026, 11, 4, 9, minutes)).toISOString();

const ran = (updatedAt: string, more: Partial<PanelRun> = {}): PanelRun => ({
  state: "ok",
  updatedAt,
  loading: false,
  ...more,
});

describe("freshnessOf", () => {
  it("has no time and no marks before any result", () => {
    const f = freshnessOf({ a: { loading: true } }, ["a"]);
    expect(f.updatedAt).toBeUndefined();
    expect([...f.outOfStep]).toEqual([]);
  });

  it("gives the oldest of the results in step, a cached one included, and marks none", () => {
    const f = freshnessOf({ a: ran(at(10)), b: ran(at(9)) }, ["a", "b"]);
    expect(f.updatedAt).toBe(at(9));
    expect([...f.outOfStep]).toEqual([]);
  });

  it("marks a result older than the newest by more than the window, leaving it out of the time", () => {
    expect(OUT_OF_STEP_MS).toBe(5 * 60_000);
    const f = freshnessOf({ a: ran(at(30)), b: ran(at(28)), c: ran(at(20)) }, [
      "a",
      "b",
      "c",
    ]);
    expect(f.updatedAt).toBe(at(28));
    expect([...f.outOfStep]).toEqual(["c"]);
  });

  it("marks a panel whose refresh failed, whatever its time", () => {
    const f = freshnessOf(
      { a: ran(at(30)), b: ran(at(30), { staleSince: at(31) }) },
      ["a", "b"]
    );
    expect(f.updatedAt).toBe(at(30));
    expect([...f.outOfStep]).toEqual(["b"]);
  });

  it("leaves out panels it is not asked about and those that are not ok", () => {
    const f = freshnessOf(
      {
        a: ran(at(30)),
        gone: ran(at(1)),
        refused: { state: "not_accessible", loading: false },
      },
      ["a", "refused"]
    );
    expect(f.updatedAt).toBe(at(30));
    expect([...f.outOfStep]).toEqual([]);
  });
});
