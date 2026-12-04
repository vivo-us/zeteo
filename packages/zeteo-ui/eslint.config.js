import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import importX from "eslint-plugin-import-x";
import tseslint from "typescript-eslint";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import js from "@eslint/js";

// Standard 6.2: imports flow one way, shared -> features -> app.
const featureNames = readdirSync(join(import.meta.dirname, "src/features"), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

// A feature never imports from another feature, not even through its barrel.
const crossFeatureZones = featureNames.map((feature) => ({
  target: `./src/features/${feature}`,
  from: "./src/features",
  except: [`./${feature}`],
  message: `Feature "${feature}" cannot import another feature. Move what both need to components/, hooks/ or lib/, or compose the screen in app/.`,
}));

// app/ imports a feature only through its barrel.
const appToFeatureBarrelOnly = {
  target: "./src/app",
  from: "./src/features",
  except: featureNames.map((feature) => `./${feature}/index.ts`),
  message:
    "app/ must import features through their barrel (@/features/<name>), not deep paths.",
};

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    plugins: {
      "import-x": importX,
    },
    settings: {
      "import-x/resolver-next": [
        createTypeScriptImportResolver({ project: "./tsconfig.json" }),
      ],
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-empty-object-type": [
        "error",
        { allowInterfaces: "always" },
      ],
      "@typescript-eslint/no-namespace": "off",
      "import-x/no-restricted-paths": [
        "error",
        {
          zones: [
            ...crossFeatureZones,
            appToFeatureBarrelOnly,
            // The MCP card is a second app: feature barrels only, and never app/.
            {
              target: "./src/mcp-card",
              from: "./src/features",
              except: featureNames.map((feature) => `./${feature}/index.ts`),
              message:
                "The MCP card imports features through their barrel (@/features/<name>), not deep paths.",
            },
            {
              target: "./src/mcp-card",
              from: "./src/app",
              message: "The MCP card never imports from the app.",
            },
            {
              target: "./src/features",
              from: "./src/app",
              message:
                "Features cannot import from the app layer. Flow is: shared -> features -> app.",
            },
            {
              target: [
                "./src/components",
                "./src/hooks",
                "./src/lib",
                "./src/types",
                "./src/utils",
                "./src/testing",
              ],
              from: ["./src/features", "./src/app"],
              message:
                "Shared code (components, hooks, lib, types, utils, testing) cannot import from features or app.",
            },
          ],
        },
      ],
      // Vite resolves `@/…` without extensions; relative imports stay inside a folder.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^\\.\\./",
              message: "Import from another folder through `@/`.",
            },
            {
              regex: "\\.(js|jsx|ts|tsx)$",
              message: "Imports carry no extension in the UI.",
            },
            {
              group: ["react-router-dom"],
              message: "Import from react-router (v7).",
            },
          ],
        },
      ],
    },
  },
  {
    ignores: ["dist/**", "dist-mcp/**", "node_modules/**"],
  }
);
