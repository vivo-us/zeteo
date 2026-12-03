import { toApiError, useZeteoApi, type ApiError } from "@/lib/api";
import type { Principal } from "./usePrincipalNames";
import { useQuery } from "@tanstack/react-query";

/** The whole directory, read through `GET /v1/principals/all` and `/v1/me/principals/all` a page at a time. */
export interface Directory {
  data: Principal[];
  /** More than the API reads (5000 users and 5000 groups) or than this reads at most: some are left out. */
  truncated: boolean;
}

/**
 * `admin`: every user and group (`zeteo.grants.read`); `mine`: everyone the
 * caller may share with (`zeteo.data.read`).
 */
export type DirectoryScope = "admin" | "mine";

const PATH: Record<DirectoryScope, string> = {
  admin: "/v1/principals/all",
  mine: "/v1/me/principals/all",
};

// Each page counts as a search (60 a minute); the API's largest page keeps a
// whole directory to a few of them. The API reads at most 5000 users and 5000
// groups, so more pages than this means rows are left out.
const PAGE_LIMIT = 200;
export const MAX_PAGES = 50;

// The pages are kept: the API reads the directory once for them all.
const STALE_MS = 5 * 60_000;

interface Page {
  data: Principal[];
  nextCursor: string | null;
}

/** Every user and group in `scope`, loaded once and kept five minutes; `enabled: false` asks nothing. */
export const useDirectory = (scope: DirectoryScope, enabled = true) => {
  const api = useZeteoApi();
  return useQuery<Directory, ApiError>({
    queryKey: ["principals", "directory", scope],
    enabled,
    staleTime: STALE_MS,
    retry: false,
    queryFn: async ({ signal }) => {
      const data: Principal[] = [];
      let cursor: string | undefined;
      try {
        for (let page = 0; page < MAX_PAGES; page++) {
          const body = (
            await api.get<Page>(PATH[scope], {
              params: { limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
              signal,
            })
          ).data;
          data.push(...body.data);
          if (!body.nextCursor) return { data, truncated: false };
          cursor = body.nextCursor;
        }
      } catch (err) {
        throw toApiError(err);
      }
      return { data, truncated: true };
    },
  });
};
