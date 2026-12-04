import type { RunResult } from "@/features/dashboards/api/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TablePanel, cell } from "./TablePanel";

describe("TablePanel", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("shows a timestamp in the viewer's zone as YYYY-MM-DD HH:MM", () => {
    vi.stubEnv("TZ", "Asia/Kolkata");
    expect(cell("2026-05-18T08:25:09.000Z", "timestamp")).toBe(
      "2026-05-18 13:55"
    );
    vi.stubEnv("TZ", "America/New_York");
    expect(cell("2026-05-18T02:05:00.000Z", "timestamp")).toBe(
      "2026-05-17 22:05"
    );
  });

  it("shows a date as given, a number with its decimals, and null as empty", () => {
    expect(cell("2026-05-18", "date")).toBe("2026-05-18");
    expect(cell(2, "number", 1)).toBe("2.0");
    expect(cell(null, "timestamp")).toBe("");
  });

  it("renders the formatted cells", () => {
    vi.stubEnv("TZ", "UTC");
    const result: RunResult = {
      columns: [
        { name: "at", type: "timestamp" },
        { name: "day", type: "date" },
      ],
      rows: [["2026-05-18T08:25:09.000Z", "2026-05-18"]],
      truncated: false,
    };
    render(
      <TablePanel chart={{ version: 1, type: "table" }} result={result} />
    );
    expect(screen.getByText("2026-05-18 08:25")).toBeInTheDocument();
    expect(screen.getByText("2026-05-18")).toBeInTheDocument();
  });

  it("right-aligns number columns, with two decimals for a non-integer by default", () => {
    const result: RunResult = {
      columns: [
        { name: "month", type: "date" },
        { name: "total", type: "number" },
      ],
      rows: [["2026-05-01", "3452924.454"]],
      truncated: false,
    };
    render(
      <TablePanel chart={{ version: 1, type: "table" }} result={result} />
    );
    const total = screen.getByText(
      (3452924.45).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    );
    expect(total.closest("td")).toHaveClass("k-data-table-align-right");
    expect(screen.getByText("2026-05-01").closest("td")).not.toHaveClass(
      "k-data-table-align-right"
    );
  });

  describe("formatting rules", () => {
    const result: RunResult = {
      columns: [
        { name: "name", type: "text" },
        { name: "margin", type: "number" },
      ],
      rows: [
        ["loss", "-2.5"],
        ["gain", 3],
      ],
      truncated: false,
    };
    const colorOf = (text: string) =>
      screen
        .getByText(text)
        .closest("td")
        ?.querySelector(".z-format")
        ?.getAttribute("data-format-color") ?? null;

    it("marks every cell of a matching row, and a cell rule's cell over it", () => {
      render(
        <TablePanel
          chart={{
            version: 1,
            type: "table",
            formatRules: [
              {
                column: "margin",
                condition: { lt: 0 },
                target: "row",
                color: "red",
              },
              {
                column: "margin",
                condition: { lt: 0 },
                target: "cell",
                color: "amber",
              },
              {
                column: "margin",
                condition: { gt: 0 },
                target: "cell",
                targetColumn: "name",
                color: "green",
              },
            ],
          }}
          result={result}
        />
      );
      expect(colorOf("loss")).toBe("red");
      expect(colorOf("-2.50")).toBe("amber");
      expect(colorOf("gain")).toBe("green");
      expect(colorOf("3")).toBeNull();
    });

    it("paints nothing for a rule whose column left the result", () => {
      render(
        <TablePanel
          chart={{
            version: 1,
            type: "table",
            formatRules: [
              {
                column: "cost",
                condition: { lt: 0 },
                target: "row",
                color: "red",
              },
            ],
          }}
          result={result}
        />
      );
      expect(screen.getByText("loss")).toBeInTheDocument();
      expect(document.querySelector(".z-format")).toBeNull();
    });
  });
});
