#!/usr/bin/env node
// Checks each released package the way a consumer receives it. Run after
// `npm run build`.
//
// - Contents: every `exports` target, README, LICENSE and NOTICE are in the
//   tarball; tests, TypeScript sources and build caches are not.
// - Exports: every `exports` entry has `types` and `default`, each built from a
//   file in `src/`, and `main` / `types` match the "." entry.
// - Dependencies: every runtime `dependency` and `peerDependency` is imported
//   by the built code or its `.d.ts` types, and everything either imports is
//   declared, along with the `@types/*` package of any package the types
//   import that ships no types of its own. (VIVO coding standards, section 4.6.)
import { execFileSync } from "node:child_process";
import { builtinModules } from "node:module";
import path from "node:path";
import fs from "node:fs";

interface ExportTarget {
  types?: string;
  default?: string;
}

interface Manifest {
  main?: string;
  types?: string;
  typings?: string;
  exports?: string | Record<string, ExportTarget | string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const readJson = <T>(file: string): T =>
  JSON.parse(fs.readFileSync(file, "utf8"));

const REQUIRED = ["package.json", "README.md", "LICENSE", "NOTICE"];
const FORBIDDEN: [RegExp, string][] = [
  [/(^|\/)tests?\//, "a test file"],
  [/\.test(-d)?\.[cm]?[jt]s$/, "a test file"],
  [/(?<!\.d)\.ts$/, "TypeScript source"],
  [/\.tsbuildinfo$/, "a build cache"],
];
const BUILTINS = new Set(builtinModules);

let failed = false;
const fail = (msg: string) => {
  console.error(`✗ ${msg}`);
  failed = true;
};

function packageName(specifier: string) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

// Comments dropped and string literals kept, so an `@example` import in a doc
// comment isn't read as an import.
const CODE =
  /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"'./][^"']*)["']/g;
const TYPE_REFERENCE = /^\/\/\/\s*<reference\s+types\s*=\s*["']([^"']+)["']/gm;

// `.js` for what the built code loads; `.d.ts` for what consumers' type checks
// resolve, which a package's runtime code may never import.
function importsOf(dir: string, extension: ".js" | ".d.ts"): Set<string> {
  const found = new Set<string>();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const name of importsOf(full, extension)) found.add(name);
    } else if (
      entry.name.endsWith(extension) &&
      (extension === ".d.ts" || !entry.name.endsWith(".d.ts"))
    ) {
      const file = fs.readFileSync(full, "utf8");
      const code = file.replace(CODE, (_, string?: string) => string ?? "");
      const specifiers = [
        ...code.matchAll(IMPORT),
        ...file.matchAll(TYPE_REFERENCE),
      ].map(([, specifier]) => specifier);
      for (const specifier of specifiers) {
        if (specifier === "node" || specifier.startsWith("node:")) continue;
        if (BUILTINS.has(specifier)) continue;
        found.add(packageName(specifier));
      }
    }
  }
  return found;
}

// `dep`'s manifest as Node would resolve it from `dir`, if it is installed.
function installed(dir: string, dep: string) {
  for (let at = dir; ; at = path.dirname(at)) {
    const root = path.join(at, "node_modules", dep);
    if (fs.existsSync(path.join(root, "package.json"))) {
      return {
        root,
        manifest: readJson<Manifest>(path.join(root, "package.json")),
      };
    }
    if (at === path.dirname(at)) return undefined;
  }
}

// The `@types/*` package that `dep`'s types come from, when `dep` ships none.
function typesPackageOf(dir: string, dep: string): string | undefined {
  const types = `@types/${dep.replace(/^@/, "").replace("/", "__")}`;
  if (!installed(dir, types)) return undefined;
  const own = installed(dir, dep);
  const shipsTypes =
    own &&
    (own.manifest.types ||
      own.manifest.typings ||
      JSON.stringify(own.manifest.exports ?? {}).includes('"types"') ||
      fs.existsSync(path.join(own.root, "index.d.ts")));
  return shipsTypes ? undefined : types;
}

function entriesOf(manifest: Manifest): Record<string, ExportTarget | string> {
  if (typeof manifest.exports === "string") {
    return { ".": { default: manifest.exports } };
  }
  return manifest.exports ?? {};
}

function checkExports(name: string, dir: string, manifest: Manifest) {
  const entries = entriesOf(manifest);
  if (!entries["."]) fail(`${name}: \`exports\` has no "." entry`);
  for (const [subpath, target] of Object.entries(entries)) {
    // A stylesheet or other asset has no types: it is exported as a plain path
    // to a file copied from src/.
    const file = typeof target === "string" ? target : target.default;
    if (file && !file.endsWith(".js")) {
      const built = file.replace(/^\.\/dist\//, "");
      if (!fs.existsSync(path.join(dir, "src", built))) {
        fail(
          `${name}: exports["${subpath}"] points at ${file}, copied from no file in src/`
        );
      }
      continue;
    }
    if (typeof target !== "object" || !target.types || !target.default) {
      fail(`${name}: exports["${subpath}"] needs both "types" and "default"`);
      continue;
    }
    const built = target.default.replace(/^\.\/dist\//, "");
    const source = path.join(dir, "src", built.replace(/\.js$/, ".ts"));
    if (!fs.existsSync(source)) {
      fail(
        `${name}: exports["${subpath}"] points at ${target.default}, built from no file in src/`
      );
    }
    if (target.types !== target.default.replace(/\.js$/, ".d.ts")) {
      fail(`${name}: exports["${subpath}"].types doesn't match its default`);
    }
  }
  const root = entries["."];
  if (typeof root === "object") {
    if (manifest.main !== root.default) {
      fail(`${name}: "main" should be ${root.default}`);
    }
    if (manifest.types !== root.types) {
      fail(`${name}: "types" should be ${root.types}`);
    }
  }
}

function checkDependencies(name: string, dir: string, manifest: Manifest) {
  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ]);
  const imported = importsOf(path.join(dir, "dist"), ".js");
  const typed = importsOf(path.join(dir, "dist"), ".d.ts");
  typed.delete(name);
  const typesPackages = new Map<string, string>();
  for (const dep of typed) {
    const types = typesPackageOf(dir, dep);
    if (types) typesPackages.set(types, dep);
  }
  for (const dep of declared) {
    if (!imported.has(dep) && !typed.has(dep) && !typesPackages.has(dep)) {
      fail(
        `${name}: declares ${dep} but neither its built code nor its types import it`
      );
    }
  }
  for (const dep of imported) {
    if (dep !== name && !declared.has(dep)) {
      fail(`${name}: imports ${dep} without declaring it`);
    }
  }
  for (const dep of typed) {
    if (!declared.has(dep) && !dep.startsWith("@types/")) {
      fail(
        `${name}: its types import ${dep} without declaring it (a peer, optional if only types need it)`
      );
    }
  }
  for (const [types, dep] of typesPackages) {
    if (!declared.has(types)) {
      fail(
        `${name}: its types import ${dep}, whose types are in ${types}; declare ${types} the way ${dep} is declared`
      );
    }
  }
}

const versions = execFileSync(
  process.execPath,
  [path.join(ROOT, "scripts", "release-versions.ts")],
  { cwd: ROOT, encoding: "utf8" }
);

for (const line of versions.trim().split("\n").filter(Boolean)) {
  const [name] = line.split(" ");
  const before: boolean = failed;
  failed = false;
  const dir = fs.realpathSync(path.join(ROOT, "node_modules", name));
  const manifest = readJson<Manifest>(path.join(dir, "package.json"));
  const [result] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json", "-w", name], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
  ) as [{ files: { path: string }[] }];
  const files = new Set(result.files.map((f) => f.path));

  const exportTargets = Object.values(entriesOf(manifest)).flatMap((t) =>
    typeof t === "string" ? [t] : Object.values(t)
  );
  for (const file of [...REQUIRED, ...exportTargets]) {
    const relative = file.replace(/^\.\//, "");
    if (!files.has(relative))
      fail(`${name}: ${relative} is not in the package`);
  }
  for (const file of files) {
    for (const [pattern, what] of FORBIDDEN) {
      if (pattern.test(file)) fail(`${name}: ${file} is ${what}`);
    }
  }
  checkExports(name, dir, manifest);
  checkDependencies(name, dir, manifest);

  if (!failed) console.log(`✓ ${name}: ${files.size} files`);
  failed = failed || before;
}

if (failed) process.exitCode = 1;
