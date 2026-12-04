import { clampSize, limitsOf, resizeSelected, sizedTo } from "./multiResize";
import { describe, expect, it } from "vitest";

describe("limitsOf", () => {
  it("keeps a section header full width and at most 3 rows", () => {
    expect(limitsOf("section")).toEqual({
      minW: 12,
      maxW: 12,
      minH: 1,
      maxH: 3,
    });
  });

  it("keeps any other panel at least 2 by 2 and at most 24 rows", () => {
    for (const kind of ["own", "linked"] as const) {
      expect(limitsOf(kind)).toEqual({ minW: 2, maxW: 12, minH: 2, maxH: 24 });
    }
  });
});

describe("clampSize", () => {
  it("keeps a size within the limits", () => {
    const limits = limitsOf("own");
    expect(clampSize({ w: 1, h: 1 }, limits)).toEqual({ w: 2, h: 2 });
    expect(clampSize({ w: 13, h: 30 }, limits)).toEqual({ w: 12, h: 24 });
    expect(clampSize({ w: 5, h: 7 }, limits)).toEqual({ w: 5, h: 7 });
  });
});

describe("sizedTo", () => {
  it("moves a panel left when its new width would pass the grid's edge", () => {
    expect(
      sizedTo({ x: 8, y: 2, w: 4, h: 3 }, { w: 6, h: 3 }, limitsOf("own"))
    ).toEqual({ x: 6, y: 2, w: 6, h: 3 });
  });
});

describe("resizeSelected", () => {
  const places = {
    a: { x: 0, y: 0, w: 4, h: 4 },
    b: { x: 4, y: 0, w: 3, h: 2 },
    s: { x: 0, y: 4, w: 12, h: 1 },
    c: { x: 8, y: 0, w: 4, h: 4 },
  };
  const kinds: Record<string, "own" | "section"> = {
    a: "own",
    b: "own",
    s: "section",
    c: "own",
  };
  const limitsFor = (id: string) => limitsOf(kinds[id]!);

  it("gives every selected panel the size, each clamped to its own limits", () => {
    expect(
      resizeSelected(places, ["a", "b", "s"], { w: 6, h: 5 }, limitsFor)
    ).toEqual({
      b: { x: 4, y: 0, w: 6, h: 5 },
      // A section header keeps its width and is at most 3 rows.
      s: { x: 0, y: 4, w: 12, h: 3 },
      a: { x: 0, y: 0, w: 6, h: 5 },
    });
  });

  it("leaves out the panels not selected and those whose place does not change", () => {
    expect(
      resizeSelected(places, ["a", "x"], { w: 4, h: 4 }, limitsFor)
    ).toEqual({});
    expect(resizeSelected(places, ["c"], { w: 1, h: 1 }, limitsFor)).toEqual({
      c: { x: 8, y: 0, w: 2, h: 2 },
    });
  });
});
