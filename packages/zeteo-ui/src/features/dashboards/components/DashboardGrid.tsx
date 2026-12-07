import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { pushRight } from "@/features/dashboards/utils/pushAside";
import type { Panel } from "@/features/dashboards/api/types";
import { useEffect, useState } from "react";
import { Button } from "@kosmeo-ui/react";
import "react-grid-layout/css/styles.css";
import {
  RESIZE_KEYS,
  limitsOf,
  resizeSelected,
  sizedTo,
  type Place,
} from "@/features/dashboards/utils/multiResize";
import {
  GRID_COLUMNS,
  GRID_GAP,
  GRID_ROW_HEIGHT,
  STACK_BELOW,
  stacked,
} from "@/features/dashboards/utils/grid";
import GridLayout, {
  useContainerWidth,
  type Layout,
  type LayoutItem,
} from "react-grid-layout";

export type { Place };

interface DashboardGridProps {
  panels: Panel[];
  /** Places changed in edit mode, by panel id; others stay where the server has them. */
  places?: Record<string, Place>;
  /** Drag (by the panel's header), resize and select, only while editing. */
  editing: boolean;
  /** The places changed so far, these panels' merged into `places`. */
  onPlacesChange?: (places: Record<string, Place>) => void;
  renderPanel: (panel: Panel) => ReactNode;
}

const NONE: ReadonlySet<string> = new Set();

/** A click that is about a control inside the panel, not the panel itself. */
const onControl = (target: EventTarget) =>
  target instanceof Element && target.closest("button, a, input") !== null;

/**
 * The dashboard's 12-column grid of panels. In Edit layout a panel is
 * dragged by its header and resized by its handle; Ctrl-click (Cmd-click on
 * macOS) selects several, and resizing any selected panel gives every
 * selected one its size, each within its own limits. From the keyboard, a
 * focused panel is selected with Space or Enter and resized with Shift and
 * the arrow keys (the selection with it, when it is selected). Esc, or a
 * click on the grid outside the panels, clears the selection.
 *
 * On a grid narrower than `STACK_BELOW` the panels stack one per row, and
 * the layout can't be changed there: places are saved for the full grid.
 */
export const DashboardGrid = ({
  panels,
  places = {},
  editing,
  onPlacesChange,
  renderPanel,
}: DashboardGridProps) => {
  const { width, containerRef } = useContainerWidth();
  // A width of 0 is a grid not laid out yet (or a test's DOM), not a narrow one.
  const stack = width > 0 && width < STACK_BELOW;
  const arranging = editing && !stack;
  const [chosen, setSelected] = useState<ReadonlySet<string>>(NONE);
  // Only panels on this grid while arranging count; the rest are forgotten.
  const selected = arranging
    ? new Set([...chosen].filter((id) => panels.some((p) => p.id === id)))
    : NONE;
  const kindOf = new Map(panels.map((p) => [p.id, p.kind]));
  const limitsFor = (id: string) => limitsOf(kindOf.get(id) ?? "own");
  const placeOf = (p: Panel): Place =>
    places[p.id] ?? { x: p.x, y: p.y, w: p.w, h: p.h };

  const clear = () => setSelected(NONE);
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const selecting = selected.size > 0;
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setSelected(NONE);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selecting]);

  const change = (changed: Record<string, Place>) => {
    if (onPlacesChange && Object.keys(changed).length > 0) {
      onPlacesChange({ ...places, ...changed });
    }
  };

  const layout: Layout = stack
    ? stacked(panels.map((p) => ({ i: p.id, ...placeOf(p) })))
    : panels.map((p) => ({
        i: p.id,
        ...placeOf(p),
        ...limitsFor(p.id),
        // A section header spans the grid: only its row and height change.
        ...(p.kind === "section" && { resizeHandles: ["s" as const] }),
      }));

  // Live while dragging a selected panel's handle: the other selected panels
  // take its size in the layout the grid is about to lay out.
  const resizeWith = (next: Layout, item: LayoutItem | null) => {
    if (!item || !selected.has(item.i) || selected.size < 2) return;
    const items = next as LayoutItem[];
    items.forEach((other, k) => {
      if (other.i !== item.i && selected.has(other.i)) {
        items[k] = sizedTo(other, item, limitsFor(other.i));
      }
    });
  };

  // Live while widening a panel: the panels it runs into on its right move
  // right with it while the row has room, before the grid would drop them
  // below it.
  const moveAside = (
    next: Layout,
    old: LayoutItem | null,
    item: LayoutItem | null
  ) => {
    if (!old || !item) return;
    const moved = pushRight(next, item.i, old.x + old.w, GRID_COLUMNS);
    if (!moved) return;
    const items = next as LayoutItem[];
    items.forEach((other, k) => {
      const x = moved.get(other.i);
      if (x !== undefined) items[k] = { ...other, x };
    });
  };

  const onItemClick = (e: MouseEvent, id: string) => {
    if (!arranging || !(e.ctrlKey || e.metaKey) || onControl(e.target)) return;
    e.preventDefault();
    toggle(id);
  };

  const onItemKey = (e: KeyboardEvent, p: Panel) => {
    if (!arranging || e.target !== e.currentTarget) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      toggle(p.id);
      return;
    }
    const step = RESIZE_KEYS[e.key];
    if (!e.shiftKey || !step) return;
    e.preventDefault();
    const at = placeOf(p);
    const size = sizedTo(
      at,
      { w: at.w + step.w, h: at.h + step.h },
      limitsFor(p.id)
    );
    const targets = selected.has(p.id) ? selected : new Set([p.id]);
    const current = Object.fromEntries(panels.map((q) => [q.id, placeOf(q)]));
    change(resizeSelected(current, targets, size, limitsFor));
  };

  return (
    <div
      ref={containerRef}
      className="z-dashboard-grid"
      onClick={(e) => {
        if (
          selecting &&
          e.target instanceof Element &&
          !e.target.closest(".react-grid-item, .z-grid-selection")
        ) {
          clear();
        }
      }}
    >
      {editing && (
        <div className="z-grid-selection" aria-live="polite">
          {stack ? (
            <span className="z-muted">
              The panels are stacked to fit this window. Widen it to move or
              resize them.
            </span>
          ) : selecting ? (
            <>
              <span>
                {selected.size} selected: resizing one resizes them all.
              </span>
              <Button
                size="sm"
                variant="secondary"
                fullWidth={false}
                onClick={clear}
              >
                Clear selection
              </Button>
            </>
          ) : (
            <span className="z-muted">
              Ctrl-click (⌘-click on a Mac) panels to resize several at once.
              From the keyboard: Space selects the focused panel, Shift and the
              arrow keys resize.
            </span>
          )}
        </div>
      )}
      <GridLayout
        width={width}
        layout={layout}
        gridConfig={{
          cols: stack ? 1 : GRID_COLUMNS,
          rowHeight: GRID_ROW_HEIGHT,
          margin: [GRID_GAP, GRID_GAP],
        }}
        dragConfig={{
          enabled: arranging,
          handle: ".z-panel-head",
          cancel: "button, a, input",
        }}
        resizeConfig={{ enabled: arranging }}
        onResize={(next, old, item) => {
          resizeWith(next, item);
          moveAside(next, old, item);
        }}
        onLayoutChange={(next) => {
          if (!arranging) return;
          change(
            Object.fromEntries(
              next.map((item) => [
                item.i,
                { x: item.x, y: item.y, w: item.w, h: item.h },
              ])
            )
          );
        }}
      >
        {panels.map((p) => {
          const isSelected = selected.has(p.id);
          return (
            <div
              key={p.id}
              data-selected={isSelected || undefined}
              {...(arranging && {
                tabIndex: 0,
                role: "group",
                "aria-label": `${p.title ?? "Untitled panel"}${isSelected ? ", selected" : ""}`,
                onClick: (e: MouseEvent) => onItemClick(e, p.id),
                onKeyDown: (e: KeyboardEvent) => onItemKey(e, p),
              })}
            >
              {renderPanel(p)}
            </div>
          );
        })}
      </GridLayout>
    </div>
  );
};
