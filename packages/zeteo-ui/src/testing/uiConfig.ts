import type { UiConfig } from "@/lib/config";
import { vi } from "vitest";

export const TEST_UI_CONFIG: UiConfig = {
  tereoUrl: "https://tereo.test",
  clientId: "zeteo-ui",
  uploads: true,
  managed: true,
};

/** A stand-in for `@/lib/config` whose `/v1/ui-config` answers at once. */
export const mockConfig = async (over: { managed?: () => boolean } = {}) => ({
  ...(await vi.importActual<typeof import("@/lib/config")>("@/lib/config")),
  loadConfig: async () => ({
    ...TEST_UI_CONFIG,
    managed: over.managed?.() ?? TEST_UI_CONFIG.managed,
  }),
});
