import type { ChartSettings } from "@/features/dashboards/api/types";
import { render, screen, within } from "@testing-library/react";
import { ChartFields, rightAxisWithin } from "./ChartFields";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const columns = [
  { name: "month", type: "date" },
  { name: "revenue", type: "number" },
  { name: "orders", type: "number" },
];

const renderFields = (chart: ChartSettings) => {
  const onChange = vi.fn();
  render(
    <ChartFields
      chart={chart}
      columns={columns}
      problems={{}}
      onChange={onChange}
    />
  );
  return onChange;
};

const rightAxis = () =>
  screen.queryByRole("group", { name: "Right axis" }) as HTMLElement | null;

describe("rightAxisWithin", () => {
  it("keeps the values still in y, and drops a right axis holding every y", () => {
    expect(rightAxisWithin(["a", "b", "c"], ["b", "x"])).toEqual(["b"]);
    expect(rightAxisWithin(["a", "b"], ["a", "b"])).toBeUndefined();
    expect(rightAxisWithin(["a"], ["a"])).toBeUndefined();
    expect(rightAxisWithin(["a", "b"], undefined)).toBeUndefined();
  });
});

describe("ChartFields right axis", () => {
  it("offers it once a chart has two values, and puts the chosen one on it", async () => {
    const onChange = renderFields({
      version: 1,
      type: "line",
      x: "month",
      y: ["revenue", "orders"],
    });
    await userEvent.click(
      within(rightAxis()!).getByRole("checkbox", { name: "orders" })
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ rightAxis: ["orders"] })
    );
  });

  it("keeps the last value on the left", () => {
    renderFields({
      version: 1,
      type: "bar",
      x: "month",
      y: ["revenue", "orders"],
      rightAxis: ["orders"],
    });
    expect(
      within(rightAxis()!).getByRole("checkbox", { name: "revenue" })
    ).toBeDisabled();
  });

  it("drops a value from the right axis when it stops being a value", async () => {
    const onChange = renderFields({
      version: 1,
      type: "area",
      x: "month",
      y: ["revenue", "orders"],
      rightAxis: ["orders"],
    });
    await userEvent.click(
      within(screen.getByRole("group", { name: "Values" })).getByRole(
        "checkbox",
        { name: "orders" }
      )
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ y: ["revenue"], rightAxis: undefined })
    );
  });

  it("is not offered for one value or a horizontal bar chart", () => {
    renderFields({ version: 1, type: "line", x: "month", y: ["revenue"] });
    expect(rightAxis()).toBeNull();
    renderFields({
      version: 1,
      type: "bar",
      x: "month",
      y: ["revenue", "orders"],
      horizontal: true,
    });
    expect(rightAxis()).toBeNull();
  });
});
