import { describe, expect, it } from "vitest";
import { stacked } from "./grid";

describe("stacked", () => {
  it("puts panels one per row in reading order, each keeping its height", () => {
    const items = [
      { i: "right", x: 6, y: 0, w: 6, h: 3 },
      { i: "below", x: 0, y: 4, w: 12, h: 2 },
      { i: "left", x: 0, y: 0, w: 2, h: 4 },
    ];
    expect(stacked(items)).toEqual([
      { i: "left", x: 0, y: 0, w: 1, h: 4 },
      { i: "right", x: 0, y: 4, w: 1, h: 3 },
      { i: "below", x: 0, y: 7, w: 1, h: 2 },
    ]);
  });

  it("leaves the items it is given unchanged", () => {
    const items = [{ i: "a", x: 3, y: 1, w: 4, h: 2 }];
    stacked(items);
    expect(items).toEqual([{ i: "a", x: 3, y: 1, w: 4, h: 2 }]);
  });
});
