import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { routes } from "./routes";
import { App } from "@/app";

// Pages wait on zeteo forever: these tests are about routing.
const get = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({
    // Nothing that opens a section, My Zeteo included.
    permissions: ["zeteo.mcp.read"],
    api: { get },
  })
);
vi.mock("@/lib/config", async () =>
  (await import("@/testing/uiConfig")).mockConfig()
);

describe("signed in with no section permission", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("shows the no-access page at /, not a blank one", async () => {
    window.history.replaceState(null, "", "/");
    render(<App />);
    expect(await screen.findByText("No access")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
  });

  it("guards the root route with an error page", () => {
    expect(routes.find((r) => r.path === "/")?.errorElement).toBeDefined();
  });
});
