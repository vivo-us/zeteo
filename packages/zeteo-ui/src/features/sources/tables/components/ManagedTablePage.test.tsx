import { SourceTestRoutes } from "@/features/sources/testing/SourceTestRoutes";
import { FS_ID, TABLE_ID, uploadGet } from "@/testing/fixtures/upload";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/testing/render";
import { makeColumn } from "@/testing/fixtures/tables";
import userEvent from "@testing-library/user-event";
import type { TableDetail } from "@/types/tables";
import { rowNamed } from "@/testing/rowNamed";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({
    permissions: () => ["zeteo.data.read", "zeteo.uploads.write"],
    api: { get, post, patch, delete: del },
  })
);

const REF = "c1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
const STATUS = "c1111111-1c7a-4a53-9d0e-6a3b1f2c4d02";
const ID = "c1111111-1c7a-4a53-9d0e-6a3b1f2c4d03";
const OTHER = "a9999999-1c7a-4a53-9d0e-6a3b1f2c4d09";

const meta = (over = {}) => ({
  type: "text" as const,
  unique: false,
  default: null,
  enumValues: null,
  ...over,
});

const managedTable = (): TableDetail => ({
  id: TABLE_ID,
  sourceId: FS_ID,
  schemaName: "zu_x",
  name: "deals",
  kind: "table",
  description: "Open deals",
  lastSeenAt: "2026-12-01T09:30:00.000Z",
  missingSince: null,
  rowCount: 2,
  lastLoadedAt: null,
  origin: { kind: "managed", primaryKeyColumnId: REF, keyStrategy: "supplied" },
  managed: { primaryKeyColumnId: REF, keyStrategy: "supplied" },
  columns: [
    makeColumn({
      id: REF,
      name: "ref",
      type: "text",
      isPrimaryKey: true,
      nullable: false,
      managed: meta({ unique: true }),
    }),
    makeColumn({
      id: STATUS,
      name: "status",
      type: "text",
      isPrimaryKey: false,
      managed: meta({ enumValues: ["open", "won", "lost"] }),
    }),
    makeColumn({
      id: ID,
      name: "id",
      type: "number",
      isPrimaryKey: false,
      managed: meta({ type: "number" }),
    }),
  ],
  relations: [
    {
      id: "d1111111-1c7a-4a53-9d0e-6a3b1f2c4d01",
      name: "owner",
      fromTableId: TABLE_ID,
      fromColumns: ["status"],
      toTableId: OTHER,
      toColumns: ["name"],
      toMany: false,
      origin: "declared",
      missingSince: null,
      enforced: true,
    },
  ],
});

const renderTable = () =>
  renderWithProviders(<SourceTestRoutes />, {
    route: `/sources/${FS_ID}/tables/${TABLE_ID}`,
  });

describe("a managed table's page", () => {
  beforeEach(() => {
    get
      .mockReset()
      .mockImplementation(
        uploadGet(undefined, undefined, (url) =>
          url === `/v1/sources/${FS_ID}/tables/${TABLE_ID}`
            ? { data: managedTable() }
            : undefined
        )
      );
    post.mockReset().mockResolvedValue({ data: {} });
    patch.mockReset().mockResolvedValue({ data: {} });
    del.mockReset().mockResolvedValue({});
  });

  it("shows the key, what makes a column unique and its allowed values", async () => {
    renderTable();
    const row = (await screen.findByText("status")).closest("tr")!;
    for (const v of ["open", "won", "lost"]) {
      expect(within(row).getByText(v)).toBeInTheDocument();
    }
    const ref = await rowNamed("ref");
    expect(within(ref).getByText("Unique")).toBeInTheDocument();
    expect(screen.getByText(/Rows are addressed by/)).toHaveTextContent(
      "ref (supplied by the writer)"
    );
    // A managed table has no file to upload again, and the system column stays.
    expect(screen.queryByRole("button", { name: "Re-upload" })).toBeNull();
    expect(
      within(
        screen.getByText("id", { selector: "span" }).closest("tr")!
      ).queryByRole("button", { name: "Edit" })
    ).toBeNull();
  });

  const openStatus = async (user: ReturnType<typeof userEvent.setup>) => {
    renderTable();
    const row = (await screen.findByText("status")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Edit" }));
    await screen.findByRole("group", { name: "Current values" });
  };

  it("renames a value only through its own control, after a confirmation", async () => {
    const user = userEvent.setup();
    await openStatus(user);
    const lost = screen.getByLabelText("Rename lost to");
    await user.clear(lost);
    await user.type(lost, "closed");
    await user.click(screen.getByRole("button", { name: "Save column" }));
    expect(
      await screen.findByText("Rows with lost become closed")
    ).toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Rename values and save" })
    );
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith(
      `/v1/sources/${FS_ID}/tables/${TABLE_ID}/columns/${STATUS}`,
      { enum: ["open", "won", "closed"], enumRenames: { lost: "closed" } }
    );
  });

  it("sends no rename when a value is removed and another added", async () => {
    const user = userEvent.setup();
    await openStatus(user);
    await user.click(
      screen.getByRole("button", { name: "Stop allowing lost" })
    );
    await user.type(screen.getByLabelText("Add allowed values"), "closed");
    await user.click(screen.getByRole("button", { name: "Save column" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith(
      `/v1/sources/${FS_ID}/tables/${TABLE_ID}/columns/${STATUS}`,
      { enum: ["open", "won", "closed"] }
    );
  });

  it("drops a column after a confirmation", async () => {
    const user = userEvent.setup();
    renderTable();
    const row = (await screen.findByText("status")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Drop status" }));
    await user.click(
      await screen.findByRole("button", { name: "Drop column" })
    );
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith(
        `/v1/sources/${FS_ID}/tables/${TABLE_ID}/columns/${STATUS}`
      )
    );
  });

  it("adds a column", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(await screen.findByRole("button", { name: "Add column" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "amount");
    await user.click(
      within(dialog).getByRole("button", { name: "Add column" })
    );
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![0]).toBe(
      `/v1/sources/${FS_ID}/tables/${TABLE_ID}/columns`
    );
  });

  it("says a relation between managed tables is enforced", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(await screen.findByRole("button", { name: /Relations/ }));
    expect(await screen.findByText("Enforced")).toBeInTheDocument();
  });
});
