import { describe, expect, it } from "vitest";
import { pushRight } from "./pushAside";

const COLS = 12;

describe("pushRight", () => {
  it("moves the panel on the right along while the row has room", () => {
    // A was 4 wide and is now 6; B sat at its right edge with a 4-column gap after it.
    const items = [
      { i: "A", x: 0, y: 0, w: 6, h: 4 },
      { i: "B", x: 4, y: 0, w: 4, h: 4 },
    ];
    expect(pushRight(items, "A", 4, COLS)).toEqual(new Map([["B", 6]]));
  });

  it("moves a row of panels along, each to the right of the last", () => {
    const items = [
      { i: "A", x: 0, y: 0, w: 5, h: 2 },
      { i: "B", x: 4, y: 0, w: 3, h: 2 },
      { i: "C", x: 7, y: 0, w: 3, h: 2 },
    ];
    expect(pushRight(items, "A", 4, COLS)).toEqual(
      new Map([
        ["B", 5],
        ["C", 8],
      ])
    );
  });

  it("gives up when a panel would leave the grid", () => {
    const items = [
      { i: "A", x: 0, y: 0, w: 7, h: 4 },
      { i: "B", x: 6, y: 0, w: 6, h: 4 },
    ];
    expect(pushRight(items, "A", 6, COLS)).toBeNull();
  });

  it("leaves a panel below alone when the resized one grows taller", () => {
    const items = [
      { i: "A", x: 0, y: 0, w: 6, h: 5 },
      { i: "below", x: 0, y: 4, w: 6, h: 2 },
    ];
    expect(pushRight(items, "A", 6, COLS)).toEqual(new Map());
  });

  it("moves only what it runs into, not panels in other rows", () => {
    const items = [
      { i: "A", x: 0, y: 0, w: 6, h: 2 },
      { i: "B", x: 4, y: 0, w: 4, h: 2 },
      { i: "other", x: 4, y: 3, w: 4, h: 2 },
    ];
    expect(pushRight(items, "A", 4, COLS)).toEqual(new Map([["B", 6]]));
  });
});
