import { ZeteoError } from "./errors.js";

const FORBIDDEN = /[/?#\\]/;

export function buildPath(
  template: string,
  params: Record<string, string>,
  /** Parameters that are data, not ids (a row's key): any non-empty text, encoded rather than refused. */
  dataParams: readonly string[] = []
): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name];
    if (
      dataParams.includes(name) &&
      typeof value === "string" &&
      value !== "" &&
      // HTTP clients resolve even a percent-encoded dot segment (%2E%2E) before
      // sending, which would address another resource: refused, not encoded.
      value !== "." &&
      value !== ".."
    ) {
      return encodeURIComponent(value);
    }
    if (
      typeof value !== "string" ||
      value === "" ||
      value === "." ||
      value === ".." ||
      FORBIDDEN.test(value)
    ) {
      throw new ZeteoError(`invalid ${name}`, {
        status: null,
        code: "invalid_id",
      });
    }
    return encodeURIComponent(value);
  });
}
