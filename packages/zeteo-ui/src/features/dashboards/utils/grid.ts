// The dashboard grid as the server lays panels out, shared by the app's grid
// and the MCP preview card (which must not pull in react-grid-layout).

/** The grid's columns, as the server lays panels out. */
export const GRID_COLUMNS = 12;
/** The tallest a panel may be, in rows, as the server allows. */
export const MAX_PANEL_HEIGHT = 24;
/** One grid row's height, in pixels. */
export const GRID_ROW_HEIGHT = 80;
/** The gap between panels, in pixels. */
export const GRID_GAP = 12;
/** The most tabs a dashboard has, as the server allows. */
export const MAX_TABS = 20;

/**
 * Below this grid width, in pixels, panels stack one per row: on 12 columns a
 * narrow panel would be too thin to read.
 */
export const STACK_BELOW = 900;

interface Placed {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The panels one per row at full width, in reading order (top to bottom,
 * then left to right), each keeping its height.
 */
export const stacked = <T extends Placed>(items: T[]): T[] => {
  let y = 0;
  return [...items]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((item) => {
      const at = { ...item, x: 0, y, w: 1 };
      y += item.h;
      return at;
    });
};
