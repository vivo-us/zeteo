import { filterParams, useCursorList } from "@/lib/api";
import type { Run, RunFilters } from "@/types/runs";

/** Runs as the API returns them, newest first, narrowed by the filters. */
export const useRuns = (filters: RunFilters = {}) =>
  useCursorList<Run>(["runs"], "/v1/runs", {
    ...filterParams({ ...filters }),
  });
