import { makePanel } from "@/features/dashboards/testing/fixtures";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PanelFrame } from "./PanelFrame";

describe("a section header", () => {
  it("shows its title and subtitle, and no chart, refresh or time", () => {
    render(
      <PanelFrame
        panel={makePanel({
          kind: "section",
          title: "Sales",
          subtitle: "By region",
          chart: undefined,
          savedQueryId: undefined,
          w: 12,
          h: 1,
        })}
        onRefresh={() => {}}
        actions={<button type="button">Remove panel</button>}
      />
    );
    const section = screen.getByRole("region", { name: "Sales" });
    expect(
      screen.getByRole("heading", { level: 2, name: "Sales" })
    ).toBeInTheDocument();
    expect(section).toHaveTextContent("By region");
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Remove panel" })
    ).toBeInTheDocument();
    expect(section).not.toHaveTextContent(/Updated/);
  });
});
