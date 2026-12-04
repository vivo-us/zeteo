import { screen, waitFor, within } from "@testing-library/react";
import { makeGrant, USER_ID } from "@/testing/fixtures/grants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SourceSharingPage } from "./SourceSharingPage";
import { renderWithProviders } from "@/testing/render";
import { optionTexts } from "@/testing/searchSelect";
import userEvent from "@testing-library/user-event";
import { SourceLayout } from "@/features/sources";
import { Route, Routes } from "react-router";
import { Suspense } from "react";
import {
  AMOUNT_ID,
  FS_ID,
  REGION_ID,
  TABLE_ID,
  uploadGet,
  makeUploadSource,
  ordersTable,
  type UploadTable,
} from "@/testing/fixtures/upload";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
const held = vi.hoisted(() => ({
  permissions: ["zeteo.data.read", "zeteo.uploads.write"],
}));
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({
    permissions: () => held.permissions,
    api: { get, post, put, patch, delete: del },
  })
);

const SharingRoutes = () => (
  <Suspense fallback={null}>
    <Routes>
      <Route path="/sources/:sourceId" element={<SourceLayout />}>
        <Route path="sharing" element={<SourceSharingPage />} />
      </Route>
    </Routes>
  </Suspense>
);

const SHARING_PAGE = `/sources/${FS_ID}/sharing`;
const renderAt = (route = SHARING_PAGE) =>
  renderWithProviders(<SharingRoutes />, { route });

const ownerGrant = makeGrant({
  id: "e2222222-1c7a-4a53-9d0e-6a3b1f2c4d02",
  principalId: "0b6c3c1e-8a52-4f7e-9b1d-2f4f8f0e9a11",
  source: { id: FS_ID, slug: "q3-sales" },
  table: { id: TABLE_ID, schemaName: "zu_x", name: "orders", missing: false },
  ownerGrant: true,
});
const shared = makeGrant({
  source: { id: FS_ID, slug: "q3-sales" },
  table: { id: TABLE_ID, schemaName: "zu_x", name: "orders", missing: false },
  allColumns: false,
  columns: [{ id: AMOUNT_ID, name: "amount", missing: false }],
});

/** Someone other than the signed-in user. */
const OTHER_OWNER = "c9999999-1c7a-4a53-9d0e-6a3b1f2c4d09";

describe("an upload source's Shared with tab", () => {
  const NOBODY = "c9999999-1c7a-4a53-9d0e-6a3b1f2c4d10";
  /** Everyone the owner may share with: the Who choices. */
  const directory = {
    data: [
      {
        type: "user",
        id: shared.principalId,
        name: "Sam Shared",
        status: "active",
      },
      {
        type: "user",
        id: ownerGrant.principalId,
        name: "Olive Owner",
        status: "active",
      },
      { type: "user", id: NOBODY, name: "Nina Nobody", status: "active" },
    ],
    truncated: false,
  };

  beforeEach(() => {
    held.permissions = ["zeteo.data.read", "zeteo.uploads.write"];
    get
      .mockReset()
      .mockImplementation(
        uploadGet(makeUploadSource, undefined, (url) =>
          url === "/v1/grants"
            ? { data: { data: [ownerGrant, shared], nextCursor: null } }
            : url === "/v1/me/principals/all"
              ? { data: directory }
              : undefined
        )
      );
    del.mockReset().mockResolvedValue({});
  });

  it("filters by who it is shared with, chosen by name from everyone the owner may share with, and by table, through the API", async () => {
    const user = userEvent.setup();
    renderAt(SHARING_PAGE);
    await screen.findByText("Owner");
    await user.click(await screen.findByRole("button", { name: /Who/ }));
    await user.click(
      await screen.findByRole("checkbox", { name: "Sam Shared" })
    );
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/v1/grants",
        expect.objectContaining({
          params: expect.objectContaining({
            "filter[sourceId]": FS_ID,
            "filter[principalType]": "user",
            "filter[principalId]": shared.principalId,
          }),
        })
      )
    );
    await user.click(screen.getByRole("button", { name: /Table/ }));
    await user.click(await screen.findByRole("checkbox", { name: "orders" }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/v1/grants",
        expect.objectContaining({
          params: expect.objectContaining({
            "filter[principalId]": shared.principalId,
            "filter[tableId]": TABLE_ID,
          }),
        })
      )
    );
  });

  it("offers anyone the owner may share with, shared with or not", async () => {
    const user = userEvent.setup();
    renderAt(SHARING_PAGE);
    await screen.findByText("Owner");
    expect(get).not.toHaveBeenCalledWith(
      "/v1/principals/all",
      expect.anything()
    );
    await user.click(await screen.findByRole("button", { name: /Who/ }));
    await user.click(
      await screen.findByRole("checkbox", { name: "Nina Nobody" })
    );
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/v1/grants",
        expect.objectContaining({
          params: expect.objectContaining({
            "filter[principalType]": "user",
            "filter[principalId]": NOBODY,
          }),
        })
      )
    );
  });

  it("has no actions column while it is shared with no one but its owner", async () => {
    get.mockImplementation(
      uploadGet(makeUploadSource, undefined, (url) =>
        url === "/v1/grants"
          ? { data: { data: [ownerGrant], nextCursor: null } }
          : undefined
      )
    );
    renderAt(SHARING_PAGE);
    await screen.findByText("Owner");
    expect(
      screen.getAllByRole("columnheader").map((h) => h.textContent)
    ).toEqual(["Who", "Table", "Columns"]);
  });

  it("lists who it is shared with, the owner's grant locked", async () => {
    const user = userEvent.setup();
    renderAt(SHARING_PAGE);
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/v1/grants",
        expect.objectContaining({
          params: expect.objectContaining({ "filter[sourceId]": FS_ID }),
        })
      )
    );
    const owner = (await screen.findByText("Owner")).closest("tr")!;
    expect(within(owner).queryByRole("button", { name: "Edit" })).toBeNull();
    const other = screen.getByText("amount").closest("tr")!;
    expect(
      within(other).getByRole("button", { name: "Edit" })
    ).toBeInTheDocument();

    await user.click(
      within(other).getByRole("button", { name: "Stop sharing" })
    );
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Stop sharing",
      })
    );
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith(`/v1/grants/${shared.id}`)
    );
    expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
  });

  it("hides Shared with from a sources admin who may not read grants", async () => {
    held.permissions = ["zeteo.data.read", "zeteo.sources.write"];
    get.mockImplementation(
      uploadGet(() => makeUploadSource({ ownerId: OTHER_OWNER }))
    );
    renderAt(SHARING_PAGE);
    await screen.findByRole("button", { name: "Edit" });
    expect(screen.queryByRole("link", { name: "Shared with" })).toBeNull();
    // The page is not found, and no grants were asked for.
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
    expect(get).not.toHaveBeenCalledWith("/v1/grants", expect.anything());
  });

  it("lists grants read-only for an admin who may read but not change them", async () => {
    held.permissions = [
      "zeteo.data.read",
      "zeteo.sources.write",
      "zeteo.grants.read",
    ];
    get.mockImplementation(
      uploadGet(
        () => makeUploadSource({ ownerId: OTHER_OWNER }),
        undefined,
        (url) =>
          url === "/v1/grants"
            ? { data: { data: [ownerGrant, shared], nextCursor: null } }
            : undefined
      )
    );
    renderAt(SHARING_PAGE);
    const other = (await screen.findByText("amount")).closest("tr")!;
    expect(within(other).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(
      within(other).queryByRole("button", { name: "Stop sharing" })
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  });

  it("lets a grants admin share and change grants on someone else's source", async () => {
    held.permissions = ["zeteo.data.read", "zeteo.grants.write"];
    get.mockImplementation(
      uploadGet(
        () => makeUploadSource({ ownerId: OTHER_OWNER }),
        undefined,
        (url) =>
          url === "/v1/grants"
            ? { data: { data: [ownerGrant, shared], nextCursor: null } }
            : undefined
      )
    );
    renderAt(SHARING_PAGE);
    const other = (await screen.findByText("amount")).closest("tr")!;
    expect(
      within(other).getByRole("button", { name: "Edit" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
    // Not a sources admin: the source itself is not theirs to change.
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  });

  it("lets a grants admin remove the former owner grant of a deleted source, and nothing else", async () => {
    const user = userEvent.setup();
    held.permissions = ["zeteo.data.read", "zeteo.grants.write"];
    const former = { ...ownerGrant, ownerGrant: false };
    get.mockImplementation(
      uploadGet(
        () =>
          makeUploadSource({
            ownerId: OTHER_OWNER,
            archivedAt: "2026-11-16T10:00:00.000Z",
          }),
        undefined,
        (url) =>
          url === "/v1/grants"
            ? { data: { data: [former], nextCursor: null } }
            : undefined
      )
    );
    renderAt(SHARING_PAGE);
    const row = (
      await screen.findByText("orders", { selector: "td *, td" })
    ).closest("tr")!;
    expect(within(row).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Stop sharing" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Stop sharing",
      })
    );
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith(`/v1/grants/${former.id}`)
    );
  });
});

describe("sharing an upload source's tables", () => {
  const NOTES_ID = "f6666666-1c7a-4a53-9d0e-6a3b1f2c4d06";
  const NEW_ID = "c1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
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

  beforeEach(() => {
    held.permissions = ["zeteo.data.read", "zeteo.uploads.write"];
    get.mockReset().mockImplementation(
      uploadGet(makeUploadSource, twoTables, (url) => {
        if (url === "/v1/grants") {
          return { data: { data: [shared], nextCursor: null } };
        }
        if (url === "/v1/me/principals") {
          return {
            data: {
              data: [
                {
                  type: "user",
                  id: NEW_ID,
                  name: "Nina New",
                  email: "nina@example.com",
                  status: "active",
                },
              ],
            },
          };
        }
        return undefined;
      })
    );
    post.mockReset().mockImplementation(async (url: string) =>
      url === "/v1/principals/lookup"
        ? {
            data: {
              data: [
                {
                  type: "user",
                  id: USER_ID,
                  name: "Sam Shared",
                  email: "sam@example.com",
                  status: "active",
                },
              ],
            },
          }
        : { data: shared }
    );
    put.mockReset().mockResolvedValue({ data: shared });
  });

  it("names who it is shared with", async () => {
    renderAt(SHARING_PAGE);
    expect(await screen.findByText("Sam Shared")).toBeInTheDocument();
  });

  it("shares a table's chosen columns with a person", async () => {
    const user = userEvent.setup();
    renderAt(SHARING_PAGE);
    await user.click(await screen.findByRole("button", { name: "Share" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("combobox"), "nina");
    await user.click(await screen.findByText("Nina New"));
    // Pick the table.
    await user.click(within(dialog).getByLabelText("Table"));
    expect(optionTexts()).toEqual(["orders", "notes"]);
    await user.click(
      [...document.querySelectorAll(".k-search-list-option")].find(
        (li) => li.textContent === "orders"
      ) as HTMLElement
    );
    await user.click(within(dialog).getByLabelText("All columns"));
    await user.click(within(dialog).getByLabelText("region"));
    await user.click(within(dialog).getByRole("button", { name: "Share" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/grants", {
        principalType: "user",
        principalId: NEW_ID,
        tableId: TABLE_ID,
        allColumns: false,
        rowAccess: "unlimited_default",
        columnIds: [REGION_ID],
      })
    );
  });

  it("changes a grant to every column", async () => {
    const user = userEvent.setup();
    renderAt(SHARING_PAGE);
    const row = (await screen.findByText("amount")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("amount")).toBeChecked();
    await user.click(within(dialog).getByLabelText("All columns"));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(`/v1/grants/${shared.id}`, {
        allColumns: true,
        rowAccess: "unlimited_default",
      })
    );
  });
});
