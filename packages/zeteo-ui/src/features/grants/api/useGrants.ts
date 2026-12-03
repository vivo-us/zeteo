import { filterParams, useCursorList } from "@/lib/api";
import type { Grant, GrantFilters } from "./types";

/** Grants in creation order, narrowed by the filters. */
export const useGrants = (filters: GrantFilters = {}) =>
  useCursorList<Grant>(["grants"], "/v1/grants", {
    ...filterParams({ ...filters }),
  });
