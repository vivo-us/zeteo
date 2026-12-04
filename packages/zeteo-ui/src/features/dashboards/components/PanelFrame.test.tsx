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
      />
    );
    expect(screen.getByText("Rows limited")).toBeInTheDocument();
    rerender(
      <PanelFrame
        panel={makePanel()}
        run={{ state: "ok", result: makeResult(), loading: false }}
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

    it("shows no time of its own when in step, a mark beside the title when not", () => {
      stubResizes();
      const updatedAt = "2026-12-04T09:00:00.000Z";
      const panelOf = (outOfStep: boolean) => (
        <PanelFrame
          panel={makePanel()}
          run={{ state: "ok", result: makeResult(), loading: false, updatedAt }}
          outOfStep={outOfStep}
          onRefresh={() => {}}
          actions={<button type="button">Remove panel</button>}
        />
      );
      const { container, rerender } = render(panelOf(false));
      act(() => resize(800));
      const head = () => container.querySelector(".z-panel-head")!;
      expect(head().querySelector(".z-panel-status")).toBeNull();
      expect(head()).not.toHaveTextContent(/Updated/);

      rerender(panelOf(true));
      // The mark sits outside the button group, which never shrinks.
      const mark = head().querySelector(".z-panel-mark")!;
      expect(mark).toHaveTextContent(/^Updated \d\d:\d\d$/);
      expect(mark.getAttribute("title")).toMatch(
        /^Updated \d\d:\d\d, before the rest of the dashboard$/
      );
      const meta = head().querySelector(".z-panel-meta")!;
      expect(meta.querySelector(".z-panel-mark")).toBeNull();

      act(() => resize(200));
      // Narrow: the time alone, still with its tooltip, and the buttons kept.
      expect(head().querySelector(".z-panel-mark")).toHaveTextContent(
        /^\d\d:\d\d$/
      );
      expect(
        within(meta as HTMLElement).getByRole("button", { name: "Refresh" })
      ).toBeInTheDocument();
      expect(
        within(meta as HTMLElement).getByRole("button", {
          name: "Panel actions",
        })
      ).toBeInTheDocument();
    });

    it("marks a failed refresh as stale, wide and narrow, with the time and error in its tooltip", () => {
      stubResizes();
      render(
        <PanelFrame
          panel={makePanel()}
          run={{
            state: "ok",
            result: makeResult(),
            loading: false,
            updatedAt: "2026-12-04T09:00:00.000Z",
            staleSince: "2026-12-04T09:05:00.000Z",
            error: {
              error: "source_unreachable",
              error_description: "The source did not answer.",
            },
          }}
        />
      );
      act(() => resize(800));
      const wide = screen.getByText(/^Stale since \d\d:\d\d$/);
      expect(wide.closest(".z-panel-mark")!.getAttribute("title")).toMatch(
        /^Stale since \d\d:\d\d, last updated \d\d:\d\d: The source did not answer\.$/
      );
      act(() => resize(200));
      const narrow = screen.getByText("Stale");
      expect(narrow.closest(".z-panel-mark")!.getAttribute("title")).toMatch(
        /^Stale since /
      );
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
