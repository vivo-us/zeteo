import { toApiError, useZeteoApi, type ApiError } from "@/lib/api";
import { useQuery } from "@tanstack/react-query";
import type { MeasureAccess } from "./types";

/** Under the measures' key, so a change to measures or editors refreshes it. */
export const measureAccessKey = (sourceId: string) => [
  "sources",
  sourceId,
  "measures",
  "access",
];

/** What the caller may change of a source's measures and metrics. */
export const useMeasureAccess = (sourceId: string) => {
  const api = useZeteoApi();
  return useQuery<MeasureAccess, ApiError>({
    queryKey: measureAccessKey(sourceId),
    retry: false,
    queryFn: async ({ signal }) => {
      try {
        return (
          await api.get<MeasureAccess>(
            `/v1/sources/${sourceId}/measure-access`,
            { signal }
          )
        ).data;
      } catch (err) {
        throw toApiError(err);
      }
    },
  });
};
