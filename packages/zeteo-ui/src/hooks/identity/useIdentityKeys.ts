import type { IdentityKey } from "@/types/identity";
import { useCursorList } from "@/lib/api";
import { useEffect } from "react";

/**
 * The identity keys a row rule can name (a key maps a person to values of a column).
 * `GET /v1/identity-keys` is paged like every list; a person picks from the
 * whole list, so the pages are read one after the other until none is left.
 */
export const useIdentityKeys = (enabled = true) => {
  const list = useCursorList<IdentityKey>(
    ["identity-keys"],
    "/v1/identity-keys",
    {},
    { enabled }
  );
  const { hasMore, loadMore, items } = list;
  useEffect(() => {
    if (hasMore) loadMore();
  }, [hasMore, loadMore, items.length]);
  return {
    keys: list.items,
    isLoading: list.isLoading || Boolean(list.hasMore),
    error: list.error,
  };
};
