import { fetchAllPages, useZeteoApi, type ApiError } from "@/lib/api";
import type { MetricListItem } from "./types";
import { useQuery } from "@tanstack/react-query";

export const metricsKey = (sourceId: string) => [
  "sources",
  sourceId,
  "metrics",
];

/** A source's metrics, all of them, as the caller may see them. */
export const useMetrics = (sourceId: string) => {
  const api = useZeteoApi();
  return useQuery<MetricListItem[], ApiError>({
    queryKey: metricsKey(sourceId),
    retry: false,
    queryFn: ({ signal }) =>
      fetchAllPages<MetricListItem>(api, `/v1/sources/${sourceId}/metrics`, {
        signal,
      }),
  });
};
