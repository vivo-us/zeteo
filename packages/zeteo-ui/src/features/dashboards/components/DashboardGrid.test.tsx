import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePanel } from "@/features/dashboards/testing/fixtures";
import { fireEvent, render, screen } from "@testing-library/react";
import { DashboardGrid, type Place } from "./DashboardGrid";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

describe("DashboardGrid", () => {
  beforeEach(() =>
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
  );
  afterEach(() => vi.unstubAllGlobals());

  const renderGrid = (editing: boolean) =>
    render(
      <DashboardGrid
        panels={[makePanel()]}
        editing={editing}
        renderPanel={(p) => <div>{p.title}</div>}
      />
    );

  // The grid's styles show a handle only on an item without react-resizable-hide.
  const shown = (container: HTMLElement) =>
    container.querySelectorAll(
      ".z-dashboard-grid .react-grid-item:not(.react-resizable-hide) > .react-resizable-handle"
    );

  it("shows each panel's resize handle in Edit layout", () => {
    expect(shown(renderGrid(true).container)).toHaveLength(1);
  });

  it("shows no resize handle outside Edit layout", () => {
    expect(shown(renderGrid(false).container)).toHaveLength(0);
  });
});

describe("DashboardGrid: selecting several panels in Edit layout", () => {
  beforeEach(() =>
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
  );
  afterEach(() => vi.unstubAllGlobals());

  const panels = [
    makePanel({ id: "a", title: "Revenue", x: 0, y: 0, w: 4, h: 4 }),
    makePanel({ id: "b", title: "Orders", x: 4, y: 0, w: 3, h: 2 }),
    makePanel({
      id: "s",
      kind: "section",
      title: "Heading",
      x: 0,
      y: 4,
      w: 12,
      h: 1,
    }),
  ];
  /** The grid as a page holds it: the places it reports are the places it is given. */
  const Harness = ({
    editing,
    onPlacesChange,
  }: {
    editing: boolean;
    onPlacesChange: (places: Record<string, Place>) => void;
  }) => {
    const [places, setPlaces] = useState<Record<string, Place>>({});
    return (
      <DashboardGrid
        panels={panels}
        places={places}
        editing={editing}
        onPlacesChange={(next) => {
          onPlacesChange(next);
          setPlaces(next);
        }}
        renderPanel={(p) => <div className="z-panel">{p.title}</div>}
      />
    );
  };
  const renderGrid = (editing = true) => {
    const onPlacesChange = vi.fn();
    const view = render(
      <Harness editing={editing} onPlacesChange={onPlacesChange} />
    );
    return { ...view, onPlacesChange };
  };
  const item = (title: string) =>
    screen.getByRole("group", { name: new RegExp(`^${title}`) });
  const isSelected = (title: string) =>
    item(title).getAttribute("data-selected") === "true";

  it("toggles a panel with Ctrl-click or Cmd-click, shown on the panel and named in its label", () => {
    renderGrid();
    fireEvent.click(item("Revenue"), { ctrlKey: true });
    expect(isSelected("Revenue")).toBe(true);
    expect(item("Revenue")).toHaveAccessibleName("Revenue, selected");
    fireEvent.click(item("Orders"), { metaKey: true });
    expect(isSelected("Orders")).toBe(true);
    expect(screen.getByText(/2 selected/)).toBeInTheDocument();
    fireEvent.click(item("Revenue"), { ctrlKey: true });
    expect(isSelected("Revenue")).toBe(false);
    // A plain click selects nothing.
    fireEvent.click(item("Heading"));
    expect(isSelected("Heading")).toBe(false);
  });

  it("clears the selection with Esc, a click outside the panels, or Clear selection", async () => {
    const { container } = renderGrid();
    fireEvent.click(item("Revenue"), { ctrlKey: true });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(isSelected("Revenue")).toBe(false);
    fireEvent.click(item("Revenue"), { ctrlKey: true });
    fireEvent.click(container.querySelector(".react-grid-layout")!);
    expect(isSelected("Revenue")).toBe(false);
    fireEvent.click(item("Revenue"), { ctrlKey: true });
    await userEvent.click(
      screen.getByRole("button", { name: "Clear selection" })
    );
    expect(isSelected("Revenue")).toBe(false);
  });

  it("selects from the keyboard and resizes every selected panel with Shift and the arrows, each within its limits", async () => {
    const { onPlacesChange } = renderGrid();
    item("Revenue").focus();
    await userEvent.keyboard(" ");
    item("Heading").focus();
    await userEvent.keyboard("{Enter}");
    item("Revenue").focus();
    onPlacesChange.mockClear();
    await userEvent.keyboard("{Shift>}{ArrowRight}{ArrowDown}{/Shift}");
    // Revenue grows to 5 wide, then 5 tall; the section header keeps its
    // width and stops at 3 rows; Orders, not selected, keeps its size (the
    // grid may move it as it reflows).
    const size = (p: Place) => [p.w, p.h];
    const last = onPlacesChange.mock.calls.at(-1)![0];
    expect(size(last.a)).toEqual([5, 5]);
    expect(size(last.s)).toEqual([12, 3]);
    expect(size(last.b ?? panels[1]!)).toEqual([3, 2]);
  });

  it("resizes only the focused panel when it is not selected", async () => {
    const { onPlacesChange } = renderGrid();
    fireEvent.click(item("Revenue"), { ctrlKey: true });
    item("Orders").focus();
    onPlacesChange.mockClear();
    await userEvent.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    const last = onPlacesChange.mock.calls.at(-1)![0];
    expect([last.b.w, last.b.h]).toEqual([2, 2]);
    expect([last.a?.w ?? 4, last.a?.h ?? 4]).toEqual([4, 4]);
  });

  it("offers no selection outside Edit layout", () => {
    renderGrid(false);
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByText(/Ctrl-click/)).toBeNull();
  });
});
