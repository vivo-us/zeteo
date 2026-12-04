import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePanel } from "@/features/dashboards/testing/fixtures";
import { DashboardGrid } from "./DashboardGrid";
import { render } from "@testing-library/react";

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
