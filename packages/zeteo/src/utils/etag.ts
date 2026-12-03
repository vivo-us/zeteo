import { createHash } from "node:crypto";

const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0
          )
        )
      : v
  );

/**
 * A strong ETag for the representation the API returns, so any change a
 * client can see changes the tag. Keys are sorted, so their order does not.
 */
export const etagOf = (representation: unknown): string =>
  `"${createHash("sha256")
    .update(stableJson(representation))
    .digest("base64url")
    .slice(0, 27)}"`;

export interface EntityTag {
  weak: boolean;
  opaque: string;
}

/**
 * An `If-Match` value: `*`, or a comma-separated list of entity tags (RFC 9110
 * 8.8.3). A bare token without quotes is read as a strong tag, for clients
 * that never quoted theirs.
 */
export const parseEntityTagList = (header: string): EntityTag[] | "*" => {
  if (header.trim() === "*") return "*";
  return header
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => {
      const weak = s.startsWith("W/");
      const tag = weak ? s.slice(2) : s;
      const opaque =
        tag.length >= 2 && tag.startsWith('"') && tag.endsWith('"')
          ? tag.slice(1, -1)
          : tag;
      return { weak, opaque };
    });
};

/** `If-Match` compares strongly: a weak tag never matches. */
export const ifMatchPasses = (list: EntityTag[] | "*", etag: string): boolean =>
  list === "*" || list.some((t) => !t.weak && `"${t.opaque}"` === etag);
