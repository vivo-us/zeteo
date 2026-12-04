import { makePanel, makeResult } from "@/features/dashboards/testing/fixtures";
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { PanelFrame } from "./PanelFrame";

vi.mock("./charts/Chart", () => ({
  Chart: ({ chart }: { chart: { type: string } }) => (
    <div data-testid="chart">{chart.type} chart</div>
  ),
}));

describe("PanelFrame", () => {
  it("shows no endless spinner for a result whose panel has no chart settings yet", () => {
    render(
      <PanelFrame
        panel={makePanel({
          state: "needs_update",
          message: "This panel needs updating by its owner.",
          chart: undefined,
        })}
        run={{ state: "ok", result: makeResult(), loading: false }}
        now={Date.now()}
      />
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByTestId("chart")).toBeNull();
    expect(
      screen.getByText("This panel changed; reloading the dashboard.")
    ).toBeInTheDocument();
  });

  it("draws the chart of a result", () => {
    render(
      <PanelFrame
        panel={makePanel()}
        run={{ state: "ok", result: makeResult(), loading: false }}
        now={Date.now()}
      />
    );
    expect(screen.getByTestId("chart")).toBeInTheDocument();
  });

  it("shows a Rows limited pill only when the viewer's rows are limited", () => {
    const { rerender } = render(
      <PanelFrame
        panel={makePanel()}
        run={{
          state: "ok",
          result: makeResult(),
          rowsLimited: true,
          loading: false,
        }}
        now={Date.now()}
      />
    );
    expect(screen.getByText("Rows limited")).toBeInTheDocument();
    rerender(
      <PanelFrame
        panel={makePanel()}
        run={{ state: "ok", result: makeResult(), loading: false }}
        now={Date.now()}
      />
    );
    expect(screen.queryByText("Rows limited")).toBeNull();
  });

  describe("an editor's actions", () => {
    /** Resizes every observed panel to `width` pixels. */
    let resize: (width: number) => void = () => {};

    const stubResizes = () =>
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(private callback: ResizeObserverCallback) {}
          observe() {
            resize = (width) =>
              this.callback(
                [{ contentRect: { width } } as ResizeObserverEntry],
                this as unknown as ResizeObserver
              );
          }
          unobserve() {}
          disconnect() {}
        }
      );

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const renderWithActions = () =>
      render(
        <PanelFrame
          panel={makePanel()}
          run={{ state: "ok", result: makeResult(), loading: false }}
          now={Date.now()}
          actions={
            <>
              <button type="button">Save as saved panel</button>
              <button type="button">Remove panel</button>
            </>
          }
        />
      );

    it("shows them in the header of a wide panel", () => {
      stubResizes();
      renderWithActions();
      act(() => resize(800));
      expect(
        screen.getByRole("button", { name: "Remove panel" })
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Panel actions" })
      ).toBeNull();
    });

    it("folds them into a menu on a narrow panel, where each stays reachable", async () => {
      stubResizes();
      renderWithActions();
      act(() => resize(200));
      expect(screen.queryByRole("button", { name: "Remove panel" })).toBeNull();

      const trigger = screen.getByRole("button", { name: "Panel actions" });
      expect(screen.queryByRole("group", { name: "Panel actions" })).toBeNull();
      await userEvent.click(trigger);
      const menu = screen.getByRole("group", { name: "Panel actions" });
      expect(
        within(menu).getByRole("button", { name: "Save as saved panel" })
      ).toBeVisible();
      await userEvent.click(
        within(menu).getByRole("button", { name: "Remove panel" })
      );
      expect(screen.queryByRole("group", { name: "Panel actions" })).toBeNull();
    });

    it("unfolds them again when the panel is widened", () => {
      stubResizes();
      renderWithActions();
      act(() => resize(200));
      act(() => resize(600));
      expect(
        screen.getByRole("button", { name: "Remove panel" })
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Panel actions" })
      ).toBeNull();
    });
  });
});
