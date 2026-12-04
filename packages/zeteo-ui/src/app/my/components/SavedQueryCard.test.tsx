import { makeSavedQuery } from "@/testing/fixtures/savedQueries";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/testing/render";
import { describe, expect, it, vi } from "vitest";
import { SavedQueryCard } from "./SavedQueryCard";

vi.mock("@tereo-io/react", async () =>
  (await import("@/testing/authMock")).mockTereo({
    permissions: ["zeteo.data.read"],
  })
);

describe("SavedQueryCard", () => {
  it("marks a saved query that is available for dashboards", () => {
    renderWithProviders(
      <SavedQueryCard
        savedQuery={makeSavedQuery({ availableForDashboards: true })}
        kind="mine"
      />
    );
    expect(screen.getByText("Available for dashboards")).toBeInTheDocument();
  });

  it("has no mark when it is not", () => {
    renderWithProviders(
      <SavedQueryCard
        savedQuery={makeSavedQuery({ availableForDashboards: false })}
        kind="mine"
      />
    );
    expect(
      screen.queryByText("Available for dashboards")
    ).not.toBeInTheDocument();
  });

  it("gives a long title its own line, with the source and the mark below it", () => {
    const name = "Exec Summary - By account type by month";
    renderWithProviders(
      <SavedQueryCard
        savedQuery={makeSavedQuery({ name, availableForDashboards: true })}
        kind="mine"
      />
    );
    const heading = screen.getByRole("heading", { name });
    expect(heading.parentElement?.children).toHaveLength(2);
    const below = heading.nextElementSibling as HTMLElement;
    expect(within(below).getByText("Available for dashboards")).toBeVisible();
    expect(below.querySelector("code")).not.toBeNull();
  });
});
