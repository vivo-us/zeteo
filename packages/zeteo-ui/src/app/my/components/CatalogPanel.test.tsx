import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/testing/render";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CatalogList } from "./CatalogPanel";

const get = vi.hoisted(() => vi.fn());
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({ api: { get } })
);

const source = (extra: object) => ({
  slug: "sales",
  name: "Sales",
  type: "postgres",
  tables: [{ name: "orders", kind: "table", columns: [], relations: [] }],
  ...extra,
});

describe("CatalogList metrics", () => {
  it("lists a source's metrics with their descriptions", async () => {
    get.mockResolvedValue({
      data: {
        sources: [
          source({
            metrics: [{ name: "margin_pct", description: "Margin as a share" }],
          }),
        ],
      },
    });
    const user = userEvent.setup();
    renderWithProviders(<CatalogList />);
    await user.click(await screen.findByRole("button", { name: /Sales/ }));
    const list = screen.getByRole("list", { name: "Metrics in Sales" });
    expect(list).toHaveTextContent("margin_pct");
    expect(list).toHaveTextContent("Margin as a share");
  });

  it("shows no metrics list when the catalogue has none", async () => {
    get.mockResolvedValue({ data: { sources: [source({})] } });
    const user = userEvent.setup();
    renderWithProviders(<CatalogList />);
    await user.click(await screen.findByRole("button", { name: /Sales/ }));
    expect(screen.queryByRole("list", { name: /Metrics in/ })).toBeNull();
  });

  it("marks a table whose rows are limited, with the reason as its tooltip", async () => {
    get.mockResolvedValue({
      data: {
        sources: [
          source({
            tables: [
              {
                name: "orders",
                kind: "table",
                rowsLimited: true,
                rowsLimitedReason: "region is one of your regions",
              },
              { name: "items", kind: "table", rowsLimited: false },
            ],
          }),
        ],
      },
    });
    const user = userEvent.setup();
    renderWithProviders(<CatalogList />);
    await user.click(await screen.findByRole("button", { name: /Sales/ }));
    const pills = screen.getAllByText("Rows limited");
    expect(pills).toHaveLength(1);
    expect(pills[0].closest("[title]")).toHaveAttribute(
      "title",
      "region is one of your regions"
    );
  });
});

describe("CatalogList tables", () => {
  it("groups a database source's tables by schema, each name whole with its tooltip", async () => {
    get.mockResolvedValue({
      data: {
        sources: [
          source({
            tables: [
              { name: "employee", schemaName: "humanresources", kind: "table" },
              {
                name: "employeedepartmenthistory",
                schemaName: "humanresources",
                kind: "table",
              },
              { name: "employee", schemaName: "person", kind: "view" },
            ],
          }),
        ],
      },
    });
    const user = userEvent.setup();
    renderWithProviders(<CatalogList />);
    await user.click(await screen.findByRole("button", { name: /Sales/ }));

    expect(
      screen.getByRole("heading", { name: "humanresources" })
    ).toBeInTheDocument();
    const hr = screen.getByRole("list", { name: "Tables in humanresources" });
    const person = screen.getByRole("list", { name: "Tables in person" });
    expect(hr).toHaveTextContent("employeedepartmenthistory");
    expect(person).toHaveTextContent("employee");
    expect(person).not.toHaveTextContent("employeedepartmenthistory");
    const name = within(hr).getByText("employeedepartmenthistory");
    expect(name).toHaveAttribute("title", "employeedepartmenthistory");
    expect(name).toHaveClass("z-catalog-table-name");
    // Sized to the longest name in the group.
    expect(hr.style.getPropertyValue("--z-catalog-col")).toBe(
      `${(25 * 0.62 + 1).toFixed(1)}em`
    );
  });

  it("lists an upload source's tables without its storage schema", async () => {
    get.mockResolvedValue({
      data: {
        sources: [
          source({
            type: "upload",
            tables: [{ name: "budget", schemaName: "zu_0123", kind: "table" }],
          }),
        ],
      },
    });
    const user = userEvent.setup();
    renderWithProviders(<CatalogList />);
    await user.click(await screen.findByRole("button", { name: /Sales/ }));
    expect(screen.queryByRole("heading", { name: "zu_0123" })).toBeNull();
    expect(
      screen.getByRole("list", { name: "Tables in Sales" })
    ).toHaveTextContent("budget");
  });
});
