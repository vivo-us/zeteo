import { render, screen, within } from "@testing-library/react";
import { pickOption } from "@/testing/searchSelect";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChartFields } from "./ChartFields";
import { useState } from "react";
import type {
  FormatRule,
  TableSettings,
} from "@/features/dashboards/api/types";

const columns = [
  { name: "name", type: "text" },
  { name: "margin", type: "number" },
  { name: "closed", type: "date" },
];

const red: FormatRule = {
  column: "margin",
  condition: { lt: 0 },
  target: "row",
  color: "red",
};
const green: FormatRule = {
  column: "name",
  condition: { contains: "vip" },
  target: "cell",
  color: "green",
};

/** ChartFields over a table, its changes kept, the last one reported. */
const renderTable = (
  formatRules?: FormatRule[],
  problems: Record<string, string[]> = {}
) => {
  const onChange = vi.fn();
  const Harness = () => {
    const [chart, setChart] = useState<TableSettings>({
      version: 1,
      type: "table",
      ...(formatRules && { formatRules }),
    });
    return (
      <ChartFields
        chart={chart}
        columns={columns}
        problems={problems}
        onChange={(next) => {
          setChart(next as TableSettings);
          onChange(next);
        }}
      />
    );
  };
  render(<Harness />);
  const last = () =>
    (onChange.mock.lastCall?.[0] as TableSettings | undefined)?.formatRules;
  return { last };
};

const rule = (n: number) => screen.getByRole("group", { name: `Rule ${n}` });

describe("FormatRulesField", () => {
  it("adds a rule colouring the row red when the first number is below 0", async () => {
    const user = userEvent.setup();
    const { last } = renderTable();
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    expect(last()).toEqual([red]);
    expect(within(rule(1)).getByLabelText("Value")).toHaveValue(0);
  });

  it("changes the condition, the value, the cell and the colour", async () => {
    const user = userEvent.setup();
    const { last } = renderTable([red]);
    await pickOption(
      user,
      within(rule(1)).getByLabelText("Condition"),
      "is between"
    );
    const [from, to] = [
      within(rule(1)).getByLabelText("From"),
      within(rule(1)).getByLabelText("To"),
    ];
    await user.type(to, "5");
    expect(from).toHaveValue(0);
    expect(last()?.[0]?.condition).toEqual({ between: [0, 5] });
    await pickOption(
      user,
      within(rule(1)).getByLabelText("Colour"),
      "The name cell"
    );
    await pickOption(user, within(rule(1)).getByLabelText("In"), "Amber");
    expect(last()).toEqual([
      {
        column: "margin",
        condition: { between: [0, 5] },
        target: "cell",
        targetColumn: "name",
        color: "amber",
      },
    ]);
  });

  it("offers only the operators a column's type takes, and empties for any", async () => {
    const user = userEvent.setup();
    renderTable([green]);
    await user.click(within(rule(1)).getByLabelText("Condition"));
    const offered = Array.from(
      document.querySelectorAll(".k-search-list-option")
    ).map((li) => li.textContent);
    expect(offered).toEqual([
      "is",
      "is not",
      "is one of",
      "is none of",
      "contains",
      "starts with",
      "is empty",
      "is not empty",
    ]);
  });

  it("takes a list of values separated by commas", async () => {
    const user = userEvent.setup();
    const { last } = renderTable([green]);
    await pickOption(
      user,
      within(rule(1)).getByLabelText("Condition"),
      "is one of"
    );
    const list = within(rule(1)).getByLabelText("Values, separated by commas");
    await user.clear(list);
    await user.type(list, "north, south,");
    expect(list).toHaveValue("north, south,");
    expect(last()?.[0]?.condition).toEqual({ in: ["north", "south"] });
  });

  it("moves and removes rules, and drops the list with the last one", async () => {
    const user = userEvent.setup();
    const { last } = renderTable([red, green]);
    await user.click(screen.getByRole("button", { name: "Move rule 2 up" }));
    expect(last()).toEqual([green, red]);
    await user.click(screen.getByRole("button", { name: "Remove rule 1" }));
    expect(last()).toEqual([red]);
    await user.click(screen.getByRole("button", { name: "Remove rule 1" }));
    expect(last()).toBeUndefined();
  });

  it("says when a rule's column left the result, a value is missing, or the server found a problem", () => {
    renderTable(
      [{ ...red, column: "cost" }, { ...red, condition: { lt: "" } }, red],
      { "formatRules.2": ["wrong_value"] }
    );
    expect(within(rule(1)).getByRole("alert")).toHaveTextContent(
      "The saved query's result has no such column."
    );
    expect(within(rule(2)).getByRole("alert")).toHaveTextContent(
      "Give this condition a value of the column's type."
    );
    expect(within(rule(3)).getByRole("alert")).toHaveTextContent(
      "This value is not of the column's type."
    );
  });
});
