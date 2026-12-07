import type { Panel } from "@/features/dashboards/api/types";
import { GRID_COLUMNS, MAX_PANEL_HEIGHT } from "./grid";

// Resizing several panels at once in Edit layout: every selected panel takes
// the size the resized one was given, as far as its own limits allow.

/** A section header is a heading, not a panel to read: a few rows at most. */
export const MAX_SECTION_HEIGHT = 3;

export interface Size {
  w: number;
  h: number;
}

export interface Place extends Size {
  x: number;
  y: number;
}

/** The sizes a panel may take on the grid. */
export interface SizeLimits {
  minW: number;
  maxW: number;
  minH: number;
  maxH: number;
}

/** What a panel of `kind` may be: a section header spans the grid and is at most 3 rows tall; any other panel is at least 2 by 2. */
export const limitsOf = (kind: Panel["kind"]): SizeLimits =>
  kind === "section"
    ? {
        minW: GRID_COLUMNS,
        maxW: GRID_COLUMNS,
        minH: 1,
        maxH: MAX_SECTION_HEIGHT,
      }
    : { minW: 2, maxW: GRID_COLUMNS, minH: 2, maxH: MAX_PANEL_HEIGHT };

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** `size` within `limits`. */
export const clampSize = (size: Size, limits: SizeLimits): Size => ({
  w: clamp(size.w, limits.minW, limits.maxW),
  h: clamp(size.h, limits.minH, limits.maxH),
});

/** `place` at `size`, clamped to `limits`; a panel the new width would push past the grid's right edge moves left. */
export const sizedTo = <T extends Place>(
  place: T,
  size: Size,
  limits: SizeLimits
): T => {
  const { w, h } = clampSize(size, limits);
  return { ...place, w, h, x: Math.min(place.x, GRID_COLUMNS - w) };
};

/**
 * The places with each panel in `selected` given `size` (clamped to its own
 * limits, `limitsFor`), the others as they are. Only the panels whose place
 * changes are in the result.
 */
export const resizeSelected = (
  places: Readonly<Record<string, Place>>,
  selected: Iterable<string>,
  size: Size,
  limitsFor: (id: string) => SizeLimits
): Record<string, Place> => {
  const changed: Record<string, Place> = {};
  for (const id of selected) {
    const place = places[id];
    if (!place) continue;
    const next = sizedTo(place, size, limitsFor(id));
    if (next.w !== place.w || next.h !== place.h || next.x !== place.x) {
      changed[id] = next;
    }
  }
  return changed;
};

/** The arrow keys that resize with Shift held: a column or a row at a time. */
export const RESIZE_KEYS: Readonly<Record<string, Size>> = {
  ArrowRight: { w: 1, h: 0 },
  ArrowLeft: { w: -1, h: 0 },
  ArrowDown: { w: 0, h: 1 },
  ArrowUp: { w: 0, h: -1 },
};
