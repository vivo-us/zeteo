import { makeRelation } from "@/features/sources/relations/testing/fixtures";
import { makeMeasure } from "@/features/sources/measures/testing/fixtures";
import { optionTexts, pickOption } from "@/testing/searchSelect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { SOURCE_ID } from "@/testing/fixtures/sources";
import { renderWithProviders } from "@/testing/render";
import userEvent from "@testing-library/user-event";
import { MeasureForm } from "./MeasureForm";
import {
  CUSTOMERS_ID,
  ORDERS_ID,
  makeColumn,
  makeTable,
  makeTableDetail,
} from "@/testing/fixtures/tables";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({ api: { get, post, patch } })
);

const label = (text: string) => new RegExp(`^${text}( \\*)?$`);
const field = (text: string) => screen.getByLabelText(label(text));
type User = ReturnType<typeof userEvent.setup>;

const fill = async (user: User) => {
  await user.type(field("Name"), "paid_revenue");
  await pickOption(user, field("Table"), "orders");
  await user.type(field("Description"), "Revenue of paid orders");
  // userEvent treats { as a key; paste the JSON.
  await user.click(field("Formula \\(JSON\\)"));
  await user.paste('{"sum":"amt"}');
};

describe("MeasureForm", () => {
  beforeEach(() => {
    post.mockReset();
    get.mockReset().mockResolvedValue({
      data: { data: [makeTable()], nextCursor: null },
    });
  });

  it("shows a server plan error under the formula field at its path", async () => {
    post.mockRejectedValue({
      status: 400,
      code: "not_found_or_not_accessible",
      message: "Column amt was not found or is not accessible",
      path: ["formula", "sum"],
    });
    const user = userEvent.setup();
    renderWithProviders(<MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Save" }));
    const error = await screen.findByText(/Column amt was not found/);
    expect(error).toHaveTextContent("formula.sum");
    expect(error.closest("[data-field='formula']")).not.toBeNull();
    expect(post).toHaveBeenCalledWith(`/v1/sources/${SOURCE_ID}/measures`, {
      name: "paid_revenue",
      description: "Revenue of paid orders",
      table: "orders",
      formula: { sum: "amt" },
    });
  });

  it("refuses formula text that is not JSON without asking the server", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />);
    await user.type(field("Name"), "paid_revenue");
    await pickOption(user, field("Table"), "orders");
    await user.type(field("Description"), "x");
    await user.type(field("Formula \\(JSON\\)"), "not json");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/not valid JSON/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it("previews the draft and shows its value", async () => {
    post.mockResolvedValue({
      data: {
        columns: [{ name: "paid_revenue", type: "number" }],
        rows: [[1234.5]],
        truncated: false,
      },
    });
    const user = userEvent.setup();
    renderWithProviders(<MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        `/v1/sources/${SOURCE_ID}/measures/preview`,
        {
          measure: {
            name: "paid_revenue",
            description: "Revenue of paid orders",
            table: "orders",
            formula: { sum: "amt" },
          },
        }
      )
    );
    expect(
      await screen.findByTestId("measure-preview-value")
    ).toHaveTextContent("1,234.5");
    expect(screen.queryByText("Rows limited")).toBeNull();
  });

  it("marks a preview whose rows a row rule limits", async () => {
    post.mockResolvedValue({
      data: {
        columns: [{ name: "paid_revenue", type: "number" }],
        rows: [[12]],
        truncated: false,
        rowsLimited: true,
      },
    });
    const user = userEvent.setup();
    renderWithProviders(<MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByTestId("measure-preview-value");
    expect(screen.getByText("Rows limited")).toBeInTheDocument();
  });

  it("clears the preview when the draft changes", async () => {
    post.mockResolvedValue({
      data: {
        columns: [{ name: "paid_revenue", type: "number" }],
        rows: [[1234.5]],
        truncated: false,
      },
    });
    const user = userEvent.setup();
    renderWithProviders(<MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByTestId("measure-preview-value");
    await user.type(field("Formula \\(JSON\\)"), " ");
    expect(screen.queryByTestId("measure-preview-value")).toBeNull();
  });

  it("shows a preview's plan error under the field at its path", async () => {
    post.mockRejectedValue({
      status: 400,
      code: "not_found_or_not_accessible",
      message: "Column amt was not found or is not accessible",
      path: ["formula", "sum"],
    });
    const user = userEvent.setup();
    renderWithProviders(<MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    const error = await screen.findByText(/Column amt was not found/);
    expect(error).toHaveTextContent("formula.sum");
    expect(error.closest("[data-field='formula']")).not.toBeNull();
  });

  it("keeps a preview error that is not the measure's in the preview", async () => {
    post.mockRejectedValue({
      status: 502,
      code: "source_unreachable",
      message: "The source could not be reached",
    });
    const user = userEvent.setup();
    renderWithProviders(<MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    const error = await screen.findByText("The source could not be reached");
    expect(error.closest("[data-field]")).toBeNull();
  });

  it("warns that a rename stops the saved queries and panels using it", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <MeasureForm
        sourceId={SOURCE_ID}
        measure={makeMeasure()}
        onDone={vi.fn()}
      />
    );
    expect(screen.queryByText(/will stop working/)).toBeNull();
    await user.type(field("Name"), "_v2");
    expect(
      screen.getByText(
        /used by 2 saved queries and 1 panel; they will stop working/
      )
    ).toBeInTheDocument();
  });

  describe("fixed and date column", () => {
    const customers = makeTable({ id: CUSTOMERS_ID, name: "customers" });
    beforeEach(() => {
      get.mockReset().mockImplementation(async (url: string) => {
        if (url.endsWith(`/tables/${ORDERS_ID}`))
          return {
            data: makeTableDetail({
              columns: [
                makeColumn({ name: "createdAt", type: "timestamp" }),
                makeColumn({ name: "note", type: "text" }),
              ],
            }),
          };
        if (url.endsWith(`/tables/${CUSTOMERS_ID}`))
          return {
            data: makeTableDetail({
              ...customers,
              columns: [makeColumn({ name: "signup_date", type: "date" })],
            }),
          };
        if (url.endsWith("/relations"))
          return { data: { data: [makeRelation()], nextCursor: null } };
        return { data: { data: [makeTable(), customers], nextCursor: null } };
      });
    });

    it("offers date columns of the table and its to-one relations", async () => {
      post.mockResolvedValue({ data: makeMeasure() });
      const user = userEvent.setup();
      renderWithProviders(
        <MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />
      );
      await fill(user);
      await user.click(field("Date column \\(optional\\)"));
      await waitFor(() =>
        expect(optionTexts()).toEqual(["createdAt", "customer.signup_date"])
      );
      await pickOption(
        user,
        field("Date column \\(optional\\)"),
        "customer.signup_date"
      );
      await user.click(screen.getByLabelText(/Fixed/));
      expect(
        screen.getByText(/Ignores the query's filters/)
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(post).toHaveBeenCalledWith(
          `/v1/sources/${SOURCE_ID}/measures`,
          expect.objectContaining({
            fixed: true,
            dateColumn: "customer.signup_date",
          })
        )
      );
    });

    it("clears the date column when the table changes", async () => {
      post.mockResolvedValue({ data: makeMeasure() });
      const user = userEvent.setup();
      renderWithProviders(
        <MeasureForm sourceId={SOURCE_ID} onDone={vi.fn()} />
      );
      await fill(user);
      await pickOption(user, field("Date column \\(optional\\)"), "createdAt");
      await pickOption(user, field("Table"), "customers");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(post).toHaveBeenCalled());
      expect(post.mock.calls[0]![1]).not.toHaveProperty("dateColumn");
    });

    it("sends only the changed fixed and date column on an edit", async () => {
      patch.mockResolvedValue({ data: makeMeasure() });
      const user = userEvent.setup();
      renderWithProviders(
        <MeasureForm
          sourceId={SOURCE_ID}
          measure={makeMeasure({ fixed: false, dateColumn: "createdAt" })}
          onDone={vi.fn()}
        />
      );
      await user.click(screen.getByLabelText(/Fixed/));
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(patch).toHaveBeenCalledWith(
          `/v1/sources/${SOURCE_ID}/measures/${makeMeasure().id}`,
          { fixed: true }
        )
      );
    });
  });
});
