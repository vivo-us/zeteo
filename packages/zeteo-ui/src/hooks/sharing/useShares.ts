import { fetchAllPages, useZeteoApi, type ApiError } from "@/lib/api";
import type { Share } from "@/types/savedQueries";
import { useQuery } from "@tanstack/react-query";
import {
  objectPath,
  resourceKey,
  type SharedObjectType,
} from "./sharedObjects";

/** Everyone a saved query, dashboard or saved panel is shared with. */
export const useShares = (objectType: SharedObjectType, id: string) => {
  const api = useZeteoApi();
  return useQuery<Share[], ApiError>({
    queryKey: [...resourceKey(objectType), id, "shares"],
    retry: false,
    queryFn: ({ signal }) =>
      fetchAllPages<Share>(api, `${objectPath(objectType, id)}/shares`, {
        signal,
      }),
  });
};
