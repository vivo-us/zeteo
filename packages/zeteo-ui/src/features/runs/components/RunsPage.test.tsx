import { filterOptionChecked, toggleFilterOption } from "@/testing/whoFilter";
import { makeSource, SOURCE_ID } from "@/testing/fixtures/sources";
import { screen, waitFor, within } from "@testing-library/react";
import { RUN_USER_ID, makeRun } from "@/testing/fixtures/runs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLocation, useNavigate } from "react-router";
import { renderWithProviders } from "@/testing/render";
import userEvent from "@testing-library/user-event";
import { RunsPage } from "./RunsPage";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const held = vi.hoisted(() => ({
  permissions: ["zeteo.runs.read", "zeteo.sources.read"],
}));
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({
    permissions: () => held.permissions,
    api: { get, post },
  })
);

const XSS = "<img src=x onerror=alert(1)>";
const hostile = makeRun({
  id: "a2222222-1c7a-4a53-9d0e-6a3b1f2c4d02",
  outcome: "failed",
  errorCode: "query_failed",
  truncated: true,
  entryPoint: "mcp",
  query: { note: XSS },
});
const running = makeRun({
  id: "a3333333-1c7a-4a53-9d0e-6a3b1f2c4d03",
  outcome: "running",
  entryPoint: "export",
  durationMs: 0,
  rowCount: null,
  sourceId: null,
  query: null,
});

const BOT_ID = "a9999999-1c7a-4a53-9d0e-6a3b1f2c4d77";
/** `GET /v1/principals/all`: the Person filter's choices, users only. */
const directory = {
  data: [
    { type: "user", id: RUN_USER_ID, name: "Ada Lovelace", status: "active" },
    {
      type: "group",
      id: "b9999999-1c7a-4a53-9d0e-6a3b1f2c4d78",
      name: "Analysts",
      status: "active",
    },
    { type: "user", id: BOT_ID, name: "Nightly export bot", status: "active" },
  ],
  truncated: false,
};

const Probe = () => {
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="search">{useLocation().search}</p>
      <button onClick={() => navigate(-1)}>Back</button>
    </>
  );
};

// Outcome and Source are kosmeo TableFilters menus: a button, then a checkbox.
const chooseFilter = async (
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  option: string
) => {
  await user.click(
    await screen.findByRole("button", { name: new RegExp(`^${title}`) })
  );
  await user.click(await screen.findByRole("checkbox", { name: option }));
};

const runParams = () =>
  get.mock.calls
    .filter(([url]) => url === "/v1/runs")
    .map(([, cfg]) => cfg.params as Record<string, unknown>);

describe("RunsPage", () => {
  beforeEach(() => {
    held.permissions = ["zeteo.runs.read", "zeteo.sources.read"];
    post
      .mockReset()
      .mockImplementation(
        async (
          _url: string,
          body: { principals: { type: string; id: string }[] }
        ) => ({
          data: {
            data: body.principals.map((p) => ({
              ...p,
              name: "Ada Lovelace",
              status: "active",
            })),
          },
        })
      );
    get.mockReset().mockImplementation(async (url: string) => {
      if (url === "/v1/runs") {
        return {
          data: { data: [makeRun(), hostile, running], nextCursor: null },
        };
      }
      if (url === "/v1/sources") {
        return { data: { data: [makeSource()], nextCursor: null } };
      }
      if (url === "/v1/principals/all") return { data: directory };
      throw new Error(`unexpected ${url}`);
    });
  });

  it("lists runs in the order given, with person, source and outcome", async () => {
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    await waitFor(() => expect(rows[0]).toHaveTextContent("Orders DB"));
    expect(
      within(rows[0]).getByRole("link", { name: "Orders DB" })
    ).toHaveAttribute("href", `/sources/${SOURCE_ID}`);
    expect(rows[0]).toHaveTextContent("OK");
    expect(rows[0]).toHaveTextContent("API");
    expect(rows[0]).toHaveTextContent("1.5 s");
    expect(rows[0].querySelector("time")).toHaveAttribute(
      "title",
      expect.stringContaining("2026")
    );
    expect(rows[1]).toHaveTextContent("Failed");
    expect(rows[1]).toHaveTextContent("query_failed");
    expect(rows[1]).toHaveTextContent("Truncated");
    expect(rows[1]).toHaveTextContent("MCP");
    expect(rows[2]).toHaveTextContent("Running");
    expect(rows[2]).toHaveTextContent("Export");
  });

  it("shows the saved query a run came from", async () => {
    get.mockImplementation(async (url: string) => {
      if (url === "/v1/runs") {
        return {
          data: {
            data: [
              makeRun({
                savedQuery: {
                  id: "c1111111-1c7a-4a53-9d0e-6a3b1f2c4d01",
                  name: "Weekly revenue",
                },
              }),
              hostile,
            ],
            nextCursor: null,
          },
        };
      }
      if (url === "/v1/sources") {
        return { data: { data: [makeSource()], nextCursor: null } };
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("Weekly revenue");
    expect(rows[1]).not.toHaveTextContent("Weekly revenue");
    await user.click(within(rows[0]).getByRole("button", { name: "Details" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Weekly revenue"
    );
  });

  it.each([
    ["dashboard", "Dashboard"],
    ["measure_preview", "Measure preview"],
  ] as const)("labels a %s run %s", async (entryPoint, label) => {
    get.mockImplementation(async (url: string) => {
      if (url === "/v1/runs") {
        return {
          data: {
            data: [makeRun({ entryPoint: entryPoint })],
            nextCursor: null,
          },
        };
      }
      if (url === "/v1/sources") {
        return { data: { data: [makeSource()], nextCursor: null } };
      }
      throw new Error(`unexpected ${url}`);
    });
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent(label);
  });

  it("shows the raw source id without zeteo.sources.read", async () => {
    held.permissions = ["zeteo.runs.read"];
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    const cell = screen.getAllByRole("row")[1].querySelectorAll("td")[2];
    expect(cell).toHaveTextContent(SOURCE_ID);
    expect(get.mock.calls.some(([url]) => url === "/v1/sources")).toBe(false);
    expect(
      screen.queryByRole("button", { name: /^Source/ })
    ).not.toBeInTheDocument();
  });

  it("maps the filters of the address to userId, sourceId and outcome", async () => {
    renderWithProviders(<RunsPage />, {
      route: `/runs?userId=${RUN_USER_ID}&sourceId=${SOURCE_ID}&outcome=timeout`,
    });
    await screen.findAllByText("Ada Lovelace");
    expect(runParams()[0]).toMatchObject({
      "filter[userId]": RUN_USER_ID,
      "filter[sourceId]": SOURCE_ID,
      "filter[outcome]": "timeout",
    });
  });

  it("ignores hand-edited invalid values in the address", async () => {
    renderWithProviders(<RunsPage />, {
      route: "/runs?userId=nope&sourceId=%3Cx%3E&outcome=weird",
    });
    await screen.findAllByText("Ada Lovelace");
    const params = runParams()[0];
    expect(params).not.toHaveProperty("userId");
    expect(params).not.toHaveProperty("sourceId");
    expect(params).not.toHaveProperty("outcome");
  });

  it("drops invalid address values from the address itself", async () => {
    renderWithProviders(
      <>
        <Probe />
        <RunsPage />
      </>,
      { route: `/runs?userId=nope&sourceId=%3Cx%3E&outcome=ok` }
    );
    await screen.findAllByText("Ada Lovelace");
    await waitFor(() =>
      expect(screen.getByTestId("search")).toHaveTextContent("?outcome=ok")
    );
    expect(screen.getByTestId("search")).not.toHaveTextContent("userId");
  });

  it("shows an active source filter as a chip without zeteo.sources.read, clearable", async () => {
    held.permissions = ["zeteo.runs.read"];
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />, {
      route: `/runs?sourceId=${SOURCE_ID}&outcome=failed`,
    });
    await screen.findAllByText("Ada Lovelace");
    const chip = screen
      .getByRole("button", { name: "Clear source" })
      .closest(".z-filter-chip")!;
    expect(chip).toHaveTextContent(`Source: ${SOURCE_ID}`);
    expect(runParams()[0]).toMatchObject({
      "filter[sourceId]": SOURCE_ID,
      "filter[outcome]": "failed",
    });
    await user.click(screen.getByRole("button", { name: "Clear source" }));
    await waitFor(() =>
      expect(runParams().at(-1)).not.toHaveProperty("filter[sourceId]")
    );
    expect(runParams().at(-1)).toMatchObject({ "filter[outcome]": "failed" });
  });

  it("keeps a source from the address in the Source filter, by name, when sources are readable", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <Probe />
        <RunsPage />
      </>,
      { route: `/runs?sourceId=${SOURCE_ID}` }
    );
    await screen.findAllByText("Ada Lovelace");
    expect(
      screen.queryByRole("button", { name: "Clear source" })
    ).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /^Source/ }));
    expect(screen.getByRole("checkbox", { name: "Orders DB" })).toBeChecked();
    expect(screen.getByTestId("search")).toHaveTextContent(
      `?sourceId=${SOURCE_ID}`
    );
  });

  it("offers users only, service accounts included, in the Person filter", async () => {
    held.permissions = ["zeteo.runs.read", "zeteo.grants.read"];
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    await user.click(await screen.findByRole("button", { name: /^Person/ }));
    expect(
      screen.getByRole("checkbox", { name: "Ada Lovelace" })
    ).toBeVisible();
    expect(
      screen.getByRole("checkbox", { name: "Nightly export bot" })
    ).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: /Analysts/ })).toBeNull();
    expect(screen.queryByText(/Filtering by person needs/)).toBeNull();
  });

  it("has no Person filter, and says why, without zeteo.grants.read", async () => {
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    await screen.findByRole("button", { name: /^Outcome/ });
    expect(screen.queryByRole("button", { name: /^Person/ })).toBeNull();
    expect(
      screen.getByText("Filtering by person needs the Read grants permission.")
    ).toBeInTheDocument();
    expect(get).not.toHaveBeenCalledWith(
      "/v1/principals/all",
      expect.anything()
    );
  });

  it("filters by a person chosen by name, through the API and the address", async () => {
    held.permissions = ["zeteo.runs.read", "zeteo.grants.read"];
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <Probe />
        <RunsPage />
      </>
    );
    await screen.findAllByText("Ada Lovelace");
    await toggleFilterOption(user, "Nightly export bot", "Person");
    await waitFor(() =>
      expect(runParams().at(-1)).toMatchObject({ "filter[userId]": BOT_ID })
    );
    expect(screen.getByTestId("search")).toHaveTextContent(`?userId=${BOT_ID}`);
  });

  it("preselects the person of the address, and clears them", async () => {
    held.permissions = ["zeteo.runs.read", "zeteo.grants.read"];
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />, {
      route: `/runs?userId=${RUN_USER_ID}`,
    });
    await screen.findAllByText("Ada Lovelace");
    expect(await filterOptionChecked(user, "Ada Lovelace", "Person")).toBe(
      true
    );
    await toggleFilterOption(user, "Ada Lovelace", "Person");
    await waitFor(() =>
      expect(runParams().at(-1)).not.toHaveProperty("filter[userId]")
    );
  });

  it("says no run matches when filters are active, and no runs recorded when none are", async () => {
    get.mockImplementation(async () => ({
      data: { data: [], nextCursor: null },
    }));
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />, { route: "/runs?outcome=refused" });
    expect(
      await screen.findByText("No run matches these filters.")
    ).toBeInTheDocument();
    expect(screen.queryByText("No runs recorded.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(await screen.findByText("No runs recorded.")).toBeInTheDocument();
  });

  it("makes a person's filter change a history step", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <Probe />
        <RunsPage />
      </>
    );
    await screen.findAllByText("Ada Lovelace");
    await chooseFilter(user, "Outcome", "Refused");
    await waitFor(() =>
      expect(screen.getByTestId("search")).toHaveTextContent("outcome=refused")
    );
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("search")).toHaveTextContent(/^$/)
    );
  });

  it("filters by outcome and by source", async () => {
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    await chooseFilter(user, "Outcome", "Refused");
    await waitFor(() =>
      expect(runParams().at(-1)).toMatchObject({ "filter[outcome]": "refused" })
    );
    await chooseFilter(user, "Source", "Orders DB");
    await waitFor(() =>
      expect(runParams().at(-1)).toMatchObject({
        "filter[outcome]": "refused",
        "filter[sourceId]": SOURCE_ID,
      })
    );
  });

  it("shows the person of the address as a chip without zeteo.grants.read, and clears it", async () => {
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />, {
      route: `/runs?userId=${RUN_USER_ID}`,
    });
    await screen.findAllByText("Ada Lovelace");
    await user.click(screen.getByRole("button", { name: "Clear person" }));
    await waitFor(() =>
      expect(runParams().at(-1)).not.toHaveProperty("filter[userId]")
    );
  });

  it("shows the query as text and adds no element from it", async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    const row = screen.getAllByRole("row")[2];
    await user.click(within(row).getByRole("button", { name: "Details" }));
    const pre = await screen.findByTestId("run-query");
    expect(pre.tagName).toBe("PRE");
    expect(pre.textContent).toContain(XSS);
    expect(document.querySelector("img")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("says no query was recorded", async () => {
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    const row = screen.getAllByRole("row")[3];
    await user.click(within(row).getByRole("button", { name: "Details" }));
    expect(await screen.findByText("No query recorded")).toBeVisible();
  });

  it("copies the query when the clipboard exists and survives its absence", async () => {
    const user = userEvent.setup();
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    await user.click(
      within(screen.getAllByRole("row")[1]).getByRole("button", {
        name: "Details",
      })
    );
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await user.click(await screen.findByRole("button", { name: "Copy" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        JSON.stringify(makeRun().query, null, 2)
      )
    );
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(screen.getByTestId("run-query")).toBeVisible();
  });

  it("is read-only: the only controls are the filters, rows' Details and source links", async () => {
    renderWithProviders(<RunsPage />);
    await screen.findAllByText("Ada Lovelace");
    await screen.findByRole("button", { name: /^Source/ });
    const allowed =
      /^(Details|Load more|Clear.*|Person|Filters|Outcome|Source|Reset)$/;
    const controls = screen
      .getAllByRole("button")
      .map((el) => el.getAttribute("aria-label") ?? el.textContent ?? "");
    expect(controls.filter((name) => !allowed.test(name.trim()))).toEqual([]);
    for (const link of screen.queryAllByRole("link")) {
      expect(link.getAttribute("href")).toMatch(/^\/sources\//);
    }
    expect(screen.getAllByRole("button", { name: "Details" })).toHaveLength(3);
  });

  it("forgets 'Copied' after two seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: vi.fn().mockResolvedValue(undefined) },
        configurable: true,
      });
      renderWithProviders(<RunsPage />);
      await screen.findAllByText("Ada Lovelace");
      await user.click(
        within(screen.getAllByRole("row")[1]).getByRole("button", {
          name: "Details",
        })
      );
      await user.click(await screen.findByRole("button", { name: "Copy" }));
      expect(await screen.findByText("Copied")).toBeVisible();
      await vi.advanceTimersByTimeAsync(2100);
      await waitFor(() =>
        expect(screen.queryByText("Copied")).not.toBeInTheDocument()
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
