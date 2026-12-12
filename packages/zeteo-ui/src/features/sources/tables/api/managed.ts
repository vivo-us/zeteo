import type { toDefinition } from "@/features/sources/tables/utils/managedDesign";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toApiError, useZeteoApi, type ApiError } from "@/lib/api";
import type { KeyStrategy, TableDetail } from "@/types/tables";

export type ColumnDefinition = ReturnType<typeof toDefinition>;

export interface CreateManagedTable {
  name: string;
  description?: string;
  /** The name of a column; leave out to key by the system column `id`. */
  primaryKey?: string;
  keyStrategy?: KeyStrategy;
  columns: ColumnDefinition[];
}

/** What changing a column may send: what is left out stays as it is. */
export interface ColumnChange {
  name?: string;
  type?: string;
  nullable?: boolean;
  unique?: boolean;
  default?: ColumnDefinition["default"] | null;
  enum?: string[] | null;
  enumRenames?: Record<string, string>;
  description?: string;
}

const call = async <T>(request: () => Promise<{ data: T }>): Promise<T> => {
  try {
    return (await request()).data;
  } catch (err) {
    throw toApiError(err);
  }
};

/** A schema change reads the catalogue again, and the owner's grant that came with a new table. */
const useRefreshed = () => {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ["sources"] });
    void queryClient.invalidateQueries({ queryKey: ["grants"] });
  };
};

/** Creates a managed table in an upload source; the key goes with it, so a double click makes one. */
export const useCreateManagedTable = (sourceId: string) => {
  const api = useZeteoApi();
  const refreshed = useRefreshed();
  return useMutation<TableDetail, ApiError, CreateManagedTable>({
    mutationFn: (body) =>
      call(() =>
        api.post<TableDetail>(`/v1/sources/${sourceId}/tables`, {
          kind: "managed",
          ...body,
        })
      ),
    onSuccess: refreshed,
  });
};

export const useAddManagedColumn = (sourceId: string, tableId: string) => {
  const api = useZeteoApi();
  const refreshed = useRefreshed();
  return useMutation<unknown, ApiError, ColumnDefinition>({
    mutationFn: (body) =>
      call(() =>
        api.post(`/v1/sources/${sourceId}/tables/${tableId}/columns`, body)
      ),
    onSuccess: refreshed,
  });
};

export const useChangeManagedColumn = (sourceId: string, tableId: string) => {
  const api = useZeteoApi();
  const refreshed = useRefreshed();
  return useMutation<
    unknown,
    ApiError,
    { columnId: string; change: ColumnChange }
  >({
    mutationFn: ({ columnId, change }) =>
      call(() =>
        api.patch(
          `/v1/sources/${sourceId}/tables/${tableId}/columns/${columnId}`,
          change
        )
      ),
    onSuccess: refreshed,
  });
};

export const useDropManagedColumn = (sourceId: string, tableId: string) => {
  const api = useZeteoApi();
  const refreshed = useRefreshed();
  return useMutation<unknown, ApiError, string>({
    mutationFn: (columnId) =>
      call(() =>
        api.delete(
          `/v1/sources/${sourceId}/tables/${tableId}/columns/${columnId}`
        )
      ),
    onSuccess: refreshed,
  });
};
