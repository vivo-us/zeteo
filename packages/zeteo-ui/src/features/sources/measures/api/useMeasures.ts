import { fetchAllPages, useZeteoApi, type ApiError } from "@/lib/api";
import type { MeasureListItem } from "./types";
import { useQuery } from "@tanstack/react-query";

export const measuresKey = (sourceId: string) => [
  "sources",
  sourceId,
  "measures",
];

/** A source's measures, all of them, as the caller may see them. */
export const useMeasures = (sourceId: string) => {
  const api = useZeteoApi();
  return useQuery<MeasureListItem[], ApiError>({
    queryKey: measuresKey(sourceId),
    retry: false,
    queryFn: ({ signal }) =>
      fetchAllPages<MeasureListItem>(api, `/v1/sources/${sourceId}/measures`, {
        signal,
      }),
  });
};
