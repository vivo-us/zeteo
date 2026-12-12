import { SourceTestRoutes } from "@/features/sources/testing/SourceTestRoutes";
import { FS_ID, TABLE_ID, uploadGet } from "@/testing/fixtures/upload";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/testing/render";
import userEvent from "@testing-library/user-event";
import { pickOption } from "@/testing/searchSelect";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({
    permissions: () => ["zeteo.data.read", "zeteo.uploads.write"],
    api: { get, post },
  })
);

const renderDesigner = () =>
  renderWithProviders(<SourceTestRoutes />, {
    route: `/sources/${FS_ID}/managed/new`,
  });

// The table's own name comes before every column's.
const tableName = () => screen.getAllByLabelText("Name")[0]!;

const column = (n: number) =>
  screen.getByRole("group", { name: `Column ${n}` });

describe("the managed table designer", () => {
  beforeEach(() => {
    get.mockReset().mockImplementation(uploadGet());
    post.mockReset().mockResolvedValue({ data: { id: TABLE_ID } });
  });

  it("refuses a system column name before asking zeteo", async () => {
    const user = userEvent.setup();
    renderDesigner();
    await screen.findByRole("heading", { name: "New table" });
    await user.type(tableName(), "deals");
    await user.type(within(column(1)).getByLabelText("Name"), "version");
    await user.click(screen.getByRole("button", { name: "Create table" }));
    expect(
      await screen.findByText(/version is a system column/)
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it("offers allowed values on a text column only, so a number column cannot get an enum", async () => {
    const user = userEvent.setup();
    renderDesigner();
    await screen.findByRole("heading", { name: "New table" });
    const first = column(1);
    await user.type(within(first).getByLabelText(/Allowed values/), "open");
    await pickOption(user, within(first).getByLabelText("Type"), "Number");
    expect(within(first).queryByLabelText(/Allowed values/)).toBeNull();
  });

  it("creates the table with its columns, default, allowed values and key", async () => {
    const user = userEvent.setup();
    renderDesigner();
    await screen.findByRole("heading", { name: "New table" });
    await user.type(tableName(), "deals");
    const first = column(1);
    await user.type(within(first).getByLabelText("Name"), "ref");
    await user.click(screen.getByRole("button", { name: "Add column" }));
    const second = column(2);
    await user.type(within(second).getByLabelText("Name"), "status");
    await user.type(
      within(second).getByLabelText(/Allowed values/),
      "open{Enter}won"
    );
    await pickOption(
      user,
      within(second).getByLabelText("Default"),
      "A fixed value"
    );
    await user.type(within(second).getByLabelText("Default value"), "open");
    await pickOption(user, screen.getByLabelText("Primary key"), "ref");

    await user.click(screen.getByRole("button", { name: "Create table" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(`/v1/sources/${FS_ID}/tables`, {
      kind: "managed",
      name: "deals",
      primaryKey: "ref",
      keyStrategy: "supplied",
      columns: [
        { name: "ref", type: "text", nullable: true, unique: false },
        {
          name: "status",
          type: "text",
          nullable: true,
          unique: false,
          default: { value: "open" },
          enum: ["open", "won"],
        },
      ],
    });
  });

  it("shows zeteo's refusal by its code", async () => {
    const user = userEvent.setup();
    post.mockReset().mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 409,
        data: { error: "name_taken", error_description: "taken" },
        headers: {},
      },
    });
    renderDesigner();
    await screen.findByRole("heading", { name: "New table" });
    await user.type(tableName(), "orders");
    await user.type(within(column(1)).getByLabelText("Name"), "ref");
    await user.click(screen.getByRole("button", { name: "Create table" }));
    expect(
      await screen.findByText(/already has a table or column with that name/)
    ).toBeInTheDocument();
  });
});
