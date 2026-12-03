import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    typecheck: {
      include: ["src/tests/**/*.test-d.ts"],
      tsconfig: "./tsconfig.json",
    },
  },
});
