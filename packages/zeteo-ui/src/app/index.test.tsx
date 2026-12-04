import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/testing/render";
import { screen } from "@testing-library/react";
import { App } from "@/app";
import axios from "axios";

describe("App", () => {
  beforeEach(() => {
    // /v1/ui-config never answers: the app stays on sign-in's loading state.
    vi.spyOn(axios, "get").mockReturnValue(new Promise(() => {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows a loading state while it signs in", () => {
    renderWithProviders(<App />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(axios.get).toHaveBeenCalledWith("/v1/ui-config", expect.anything());
  });

  it("sets the theme on the document", () => {
    renderWithProviders(<App />);
    expect(["light", "dark"]).toContain(document.documentElement.dataset.theme);
  });
});
