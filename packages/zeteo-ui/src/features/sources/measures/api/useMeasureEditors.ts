import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PrincipalRef } from "@/components/principals";
import type { MeasureEditor } from "./types";
import {
  fetchAllPages,
  toApiError,
  useZeteoApi,
  type ApiError,
} from "@/lib/api";

const editorsKey = (sourceId: string) => [
  "sources",
  sourceId,
  "measure-editors",
];

/** A source's measure editors, all of them. */
export const useMeasureEditors = (sourceId: string) => {
  const api = useZeteoApi();
  return useQuery<MeasureEditor[], ApiError>({
    queryKey: editorsKey(sourceId),
    retry: false,
    queryFn: ({ signal }) =>
      fetchAllPages<MeasureEditor>(
        api,
        `/v1/sources/${sourceId}/measure-editors`,
        { signal }
      ),
  });
};

/** Replaces the whole list. */
export const useReplaceMeasureEditors = (sourceId: string) => {
  const api = useZeteoApi();
  const queryClient = useQueryClient();
  return useMutation<MeasureEditor[], ApiError, PrincipalRef[]>({
    mutationFn: async (principals) => {
      try {
        return (
          await api.put<{ data: MeasureEditor[] }>(
            `/v1/sources/${sourceId}/measure-editors`,
            { principals }
          )
        ).data.data;
      } catch (err) {
        throw toApiError(err);
      }
    },
    onSuccess: (data) => {
      queryClient.setQueryData(editorsKey(sourceId), data);
      // Who may edit changes what the list shows.
      return queryClient.invalidateQueries({
        queryKey: ["sources", sourceId, "measures"],
      });
    },
  });
};
