import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePanel } from "@/features/dashboards/testing/fixtures";
import { render, screen } from "@testing-library/react";
import { DashboardGrid } from "./DashboardGrid";

// A grid narrower than STACK_BELOW.
vi.mock("react-grid-layout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-grid-layout")>()),
  useContainerWidth: () => ({
    width: 600,
    mounted: true,
    containerRef: { current: null },
    measureWidth: () => {},
  }),
}));

describe("DashboardGrid on a narrow window", () => {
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
    makePanel({ id: "b", title: "Orders", x: 6, y: 0, w: 6, h: 3 }),
    makePanel({ id: "a", title: "Revenue", x: 0, y: 0, w: 2, h: 4 }),
  ];

  const renderGrid = (editing: boolean, onPlacesChange = vi.fn()) =>
    render(
      <DashboardGrid
        panels={panels}
        editing={editing}
        onPlacesChange={onPlacesChange}
        renderPanel={(p) => <div>{p.title}</div>}
      />
    );

  const items = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>(".react-grid-item")].map(
      (el) => ({
        title: el.textContent,
        width: el.style.width,
        top: parseFloat(el.style.transform.split(",")[1] ?? "0"),
      })
    );

  it("stacks the panels at full width in reading order", () => {
    const shown = items(renderGrid(false).container);
    const [first, second] = [...shown].sort((p, q) => p.top - q.top);
    expect(first.title).toBe("Revenue");
    expect(second.title).toBe("Orders");
    expect(first.width).toBe(second.width);
  });

  it("says the layout can't be changed and offers no handles", () => {
    const onPlacesChange = vi.fn();
    const { container } = renderGrid(true, onPlacesChange);
    expect(screen.getByText(/stacked to fit this window/i)).toBeInTheDocument();
    expect(
      container.querySelectorAll(
        ".react-grid-item:not(.react-resizable-hide) > .react-resizable-handle"
      )
    ).toHaveLength(0);
    expect(onPlacesChange).not.toHaveBeenCalled();
  });
});
