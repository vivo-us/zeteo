import type { AxiosInstance } from "axios";
import { toApiError } from "./errors";

/** The largest page the API serves. */
const MAX_PAGE = 200;

interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/**
 * Every row of a paged list, for a screen that shows the whole set (a
 * resource's shares, a source's editors or measures): follows `nextCursor`
 * until the last page. Throws an `ApiError`.
 */
export const fetchAllPages = async <T>(
  api: AxiosInstance,
  path: string,
  opts: { signal?: AbortSignal } = {}
): Promise<T[]> => {
  const rows: T[] = [];
  let cursor: string | null = null;
  try {
    do {
      const page: Page<T> = (
        await api.get<Page<T>>(path, {
          params: { limit: MAX_PAGE, ...(cursor ? { cursor } : {}) },
          signal: opts.signal,
        })
      ).data;
      rows.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
  } catch (err) {
    throw toApiError(err);
  }
  return rows;
};
