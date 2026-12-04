import { SourceTestRoutes } from "@/features/sources/testing/SourceTestRoutes";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/testing/render";
import { optionTexts } from "@/testing/searchSelect";
import userEvent from "@testing-library/user-event";
import {
  FS_ID,
  TABLE_ID,
  uploadGet,
  makeUploadSource,
  ordersTable,
  type UploadTable,
} from "@/testing/fixtures/upload";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({
    permissions: ["zeteo.data.read", "zeteo.uploads.write"],
    api: { get, post, patch, delete: del },
  })
);

const NOTES_ID = "f6666666-1c7a-4a53-9d0e-6a3b1f2c4d06";
const RELATION_ID = "f7777777-1c7a-4a53-9d0e-6a3b1f2c4d07";

const twoTables = (): UploadTable[] => [
  ordersTable(),
  {
    id: NOTES_ID,
    name: "notes",
    description: null,
    rowCount: 2,
    lastLoadedAt: "2026-11-15T09:30:00.000Z",
    columns: [
      {
        id: "f8888888-1c7a-4a53-9d0e-6a3b1f2c4d08",
        name: "order_region",
        originalName: "Order region",
        type: "text",
        description: null,
      },
    ],
  },
];

const relation = {
  id: RELATION_ID,
  name: "region_orders",
  fromTableId: NOTES_ID,
  fromColumns: ["order_region"],
  toTableId: TABLE_ID,
  toColumns: ["region"],
  toMany: true,
  origin: "declared",
  missingSince: null,
};

const renderAt = (route = `/sources/${FS_ID}`) =>
  renderWithProviders(<SourceTestRoutes />, { route });

const TABLES_PAGE = `/sources/${FS_ID}/tables`;
const RELATIONS_PAGE = `/sources/${FS_ID}/relations`;

describe("an upload source's page: flows", () => {
  beforeEach(() => {
    get.mockReset().mockImplementation(
      uploadGet(makeUploadSource, twoTables, (url) => {
        if (url === `/v1/sources/${FS_ID}/relations`) {
          return { data: { data: [relation], nextCursor: null } };
        }
        return undefined;
      })
    );
    patch.mockReset().mockResolvedValue({ data: makeUploadSource() });
    del.mockReset().mockResolvedValue({});
  });

  it("removes a table after a confirmation", async () => {
    const user = userEvent.setup();
    renderAt(`/sources/${FS_ID}/tables/${NOTES_ID}`);
    await user.click(
      await screen.findByRole("button", { name: "Remove notes" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Remove table" })
    );
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith(
        `/v1/sources/${FS_ID}/tables/${NOTES_ID}`
      )
    );
  });

  it("describes a table through the catalogue's route", async () => {
    const user = userEvent.setup();
    renderAt(TABLES_PAGE);
    // The list offers a description where there is none.
    const notesRow = (
      await screen.findByRole("link", { name: "notes" })
    ).closest("tr")!;
    await user.click(
      within(notesRow).getByRole("link", { name: "Add description" })
    );
    await user.click(
      await screen.findByRole("button", { name: "Edit columns" })
    );
    await user.type(screen.getByLabelText("Table description"), "Free notes");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        `/v1/sources/${FS_ID}/tables/${NOTES_ID}`,
        { description: "Free notes" }
      )
    );
  });

  it("lists relations by table name, renames and removes them", async () => {
    const user = userEvent.setup();
    renderAt(RELATIONS_PAGE);
    const row = (await screen.findByText("region_orders")).closest("tr")!;
    expect(row).toHaveTextContent("notes");
    expect(row).toHaveTextContent("orders");
    expect(row).toHaveTextContent("order_region → region");
    expect(row).not.toHaveTextContent("zu_x");
    expect(row).toHaveTextContent("Many");

    await user.click(within(row).getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "region_lines");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        `/v1/sources/${FS_ID}/relations/${RELATION_ID}`,
        { name: "region_lines" }
      )
    );

    await user.click(within(row).getByRole("button", { name: "Delete" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Delete relation",
      })
    );
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith(
        `/v1/sources/${FS_ID}/relations/${RELATION_ID}`
      )
    );
  });

  it("declares a relation between its tables, named without their schema", async () => {
    const user = userEvent.setup();
    renderAt(RELATIONS_PAGE);
    await user.click(
      await screen.findByRole("button", { name: "Declare relation" })
    );
    await user.click(await screen.findByLabelText(/^From table/));
    expect(optionTexts()).toEqual(["orders", "notes"]);
  });
});
