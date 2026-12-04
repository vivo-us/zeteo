import { makeSavedQuery, SAVED_ID } from "@/testing/fixtures/savedQueries";
import { problemText } from "@/features/dashboards/utils/editing";
import { optionTexts, pickOption } from "@/testing/searchSelect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/testing/render";
import userEvent from "@testing-library/user-event";
import { PanelEditor } from "./PanelEditor";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({
    permissions: ["zeteo.data.read"],
    api: { get, post },
  })
);
vi.mock("./charts/Chart", () => ({
  Chart: ({ chart }: { chart: { type: string } }) => (
    <div data-testid="chart">{chart.type} chart</div>
  ),
}));

const monthly = makeSavedQuery({
  name: "Monthly revenue",
  query: {
    source: "sales-db",
    from: "orders",
    select: [
      { bucket: "month", column: "createdAt", as: "month" },
      { sum: "total", as: "revenue" },
    ],
    groupBy: ["month"],
  },
});

const catalog = {
  sources: [
    {
      slug: "sales-db",
      name: "Sales",
      type: "postgres",
      tables: [
        {
          name: "orders",
          kind: "table",
          columns: [
            { name: "createdAt", type: "timestamp" },
            { name: "shipped_at", type: "timestamp" },
            { name: "total", type: "number" },
          ],
          relations: [],
        },
      ],
    },
  ],
};

const result = {
  columns: [
    { name: "month", type: "timestamp" },
    { name: "revenue", type: "number" },
  ],
  rows: [
    ["2026-09-01T00:00:00.000Z", 10],
    ["2026-10-01T00:00:00.000Z", 20],
  ],
  truncated: false,
  warnings: [],
  runId: "r1",
};

const field = (label: string) => screen.getByLabelText(label);

const open = async (onSubmit = vi.fn().mockResolvedValue({})) => {
  const user = userEvent.setup();
  renderWithProviders(
    <PanelEditor
      heading="Add panel"
      submitLabel="Add panel"
      purpose="dashboard"
      allowLinked
      onSubmit={onSubmit}
      onClose={vi.fn()}
    />
  );
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      "/v1/saved-queries",
      expect.objectContaining({
        params: expect.objectContaining({ scope: "mine" }),
      })
    )
  );
  await pickOption(user, field("Saved query"), "Monthly revenue");
  return { user, onSubmit };
};

describe("PanelEditor", () => {
  beforeEach(() => {
    get.mockReset().mockImplementation(async (url: string, opts) => {
      if (url === "/v1/saved-queries") {
        return {
          data: {
            data: opts?.params?.scope === "mine" ? [monthly] : [],
            nextCursor: null,
          },
        };
      }
      if (url === `/v1/saved-queries/${SAVED_ID}`) return { data: monthly };
      if (url === "/v1/catalog") return { data: catalog };
      return { data: { data: [], nextCursor: null } };
    });
    post.mockReset().mockImplementation(async (url: string) => {
      if (url === `/v1/saved-queries/${SAVED_ID}/run`) return { data: result };
      throw new Error(`unexpected POST ${url}`);
    });
  });

  it("suggests a line for a date bucket and a number, and preselects the bucket's column as the time column", async () => {
    await open();
    await waitFor(() => expect(field("Chart type")).toHaveValue("Line"));
    await waitFor(() => expect(field("Time column")).toHaveValue("createdAt"));
    expect(await screen.findByTestId("chart")).toHaveTextContent("line chart");
    expect(field("X axis")).toHaveValue("month");
    expect(screen.getByRole("checkbox", { name: "revenue" })).toBeChecked();
  });

  it("lists every chart type in a long list, so none is cut off", async () => {
    const { user } = await open();
    await waitFor(() => expect(field("Chart type")).toHaveValue("Line"));
    await user.click(field("Chart type"));
    const list = await waitFor(() => {
      const found = document.querySelector(".k-search-list-dropdown-portal");
      if (!found) throw new Error("The chart types are not listed.");
      return found;
    });
    expect(list).toHaveClass("large");
    expect(optionTexts()).toEqual([
      "Stat",
      "Line",
      "Area",
      "Bar",
      "Pie",
      "Gauge",
      "Table",
    ]);
  });

  it("offers every reachable date or timestamp column as the time column", async () => {
    const { user } = await open();
    await waitFor(() => expect(field("Time column")).toHaveValue("createdAt"));
    await pickOption(user, field("Time column"), "shipped_at");
    expect(field("Time column")).toHaveValue("shipped_at");
  });

  it("sends the saved query, chart and time column", async () => {
    const { user, onSubmit } = await open();
    await waitFor(() => expect(field("Time column")).toHaveValue("createdAt"));
    await user.click(screen.getByRole("button", { name: "Add panel" }));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        kind: "own",
        savedQueryId: SAVED_ID,
        chart: { type: "line", version: 1, x: "month", y: ["revenue"] },
        timeColumn: "createdAt",
      })
    );
  });

  it("adds a section header with its title and subtitle, and runs nothing", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue({});
    renderWithProviders(
      <PanelEditor
        heading="Add panel"
        submitLabel="Add panel"
        purpose="dashboard"
        allowLinked
        allowSection
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    await user.click(screen.getByRole("button", { name: "Section header" }));
    const add = screen.getByRole("button", { name: "Add panel" });
    expect(add).toBeDisabled();
    await user.type(field("Title"), " Revenue ");
    await user.type(field("Subtitle (optional)"), "This quarter");
    expect(
      screen.getByRole("heading", { level: 2, name: "Revenue" })
    ).toBeInTheDocument();
    await user.click(add);
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        kind: "section",
        title: "Revenue",
        subtitle: "This quarter",
      })
    );
    expect(post).not.toHaveBeenCalled();
  });

  it("shows a server invalid_panel problem next to its setting", async () => {
    const onSubmit = vi.fn().mockRejectedValue({
      status: 400,
      code: "invalid_panel",
      message: "The chart does not fit the saved query",
      problems: [{ setting: "x", problem: "wrong_type" }],
    });
    const { user } = await open(onSubmit);
    await waitFor(() => expect(field("Chart type")).toHaveValue("Line"));
    await user.click(screen.getByRole("button", { name: "Add panel" }));
    const problem = await screen.findByText(problemText("wrong_type"));
    expect(problem.closest("[data-setting]")).toHaveAttribute(
      "data-setting",
      "x"
    );
  });

  it("shows the Rows limited pill beside a preview of limited rows, with its default tooltip", async () => {
    post.mockImplementation(async (url: string) => {
      if (url === `/v1/saved-queries/${SAVED_ID}/run`)
        return {
          data: { ...result, rowsLimited: true },
        };
      throw new Error(`unexpected POST ${url}`);
    });
    await open();
    const pill = await screen.findByText("Rows limited");
    expect(pill.closest("[title]")).toHaveAttribute(
      "title",
      expect.stringMatching(/only some rows/)
    );
  });

  it("shows no pill when the rows are not limited", async () => {
    await open();
    await screen.findByTestId("chart");
    expect(screen.queryByText("Rows limited")).toBeNull();
  });

  it("sends a table's formatting rules, and holds the save while one is unfinished", async () => {
    const { user, onSubmit } = await open();
    await waitFor(() => expect(field("Chart type")).toHaveValue("Line"));
    await pickOption(user, field("Chart type"), "Table");
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    const add = screen.getByRole("button", { name: "Add panel" });
    const value = screen.getByLabelText("Value");
    await user.clear(value);
    expect(add).toBeDisabled();
    expect(
      screen.getByText(
        "Finish or remove the formatting rules marked above to save."
      )
    ).toBeInTheDocument();
    await user.type(value, "15");
    expect(add).toBeEnabled();
    await user.click(add);
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          chart: {
            type: "table",
            version: 1,
            formatRules: [
              {
                column: "revenue",
                condition: { lt: 15 },
                target: "row",
                color: "red",
              },
            ],
          },
        })
      )
    );
  });
});
