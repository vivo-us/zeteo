export interface SpecOperation {
  method: string;
  path: string;
  operationId: string;
  /**
   * The operation's own `security`: alternatives of `BearerAuth` scopes, `[]`
   * for a public operation, null when it declares none (the global one holds).
   */
  security: string[][] | null;
}

/**
 * The operations of a bundled OpenAPI document with their `security`, read
 * line by line from the bundler's output (two-space indents, block lists).
 */
export const operationsOf = (bundled: string): SpecOperation[] => {
  const out: SpecOperation[] = [];
  let inPaths = false;
  let path = "";
  let current: SpecOperation | undefined;
  let inSecurity = false;
  for (const line of bundled.split("\n")) {
    if (/^\S/.test(line)) {
      inPaths = line === "paths:";
      current = undefined;
    }
    if (!inPaths) continue;
    const p = /^ {2}(\/\S*):$/.exec(line);
    if (p) {
      path = p[1];
      current = undefined;
      inSecurity = false;
      continue;
    }
    const m = /^ {4}(get|post|put|patch|delete):$/.exec(line);
    if (m) {
      current = { method: m[1], path, operationId: "", security: null };
      inSecurity = false;
      continue;
    }
    if (!current) continue;
    const id = /^ {6}operationId: (\w+)$/.exec(line);
    if (id) {
      current.operationId = id[1];
      out.push(current);
      continue;
    }
    if (/^ {6}security: \[\]$/.test(line)) {
      current.security = [];
      inSecurity = false;
      continue;
    }
    if (/^ {6}security:$/.test(line)) {
      current.security = [];
      inSecurity = true;
      continue;
    }
    if (/^ {6}\S/.test(line)) {
      inSecurity = false;
      continue;
    }
    if (!inSecurity) continue;
    if (/^ {8}- BearerAuth:( \[\])?$/.test(line)) {
      current.security!.push([]);
      continue;
    }
    const scope = /^ {12}- (\S+)$/.exec(line);
    if (scope) current.security![current.security!.length - 1].push(scope[1]);
  }
  return out;
};

/** Whether `a` and `b` list the same alternatives, in any order. */
export const sameAlternatives = (a: string[][], b: string[][]): boolean => {
  const key = (alts: string[][]) =>
    alts
      .map((alt) => [...alt].sort().join(" "))
      .sort()
      .join("|");
  return key(a) === key(b);
};
