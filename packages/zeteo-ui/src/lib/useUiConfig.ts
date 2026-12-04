import { useQuery } from "@tanstack/react-query";
import { loadConfig } from "./config";

/**
 * Whether Uploads are on, from `/v1/ui-config` (fetched once per page;
 * the sign-in already read it): undefined until it answers, false if it
 * cannot.
 */
export const useUploadsEnabled = (): boolean | undefined => {
  const { data, isError } = useQuery({
    queryKey: ["ui-config"],
    queryFn: loadConfig,
    staleTime: Infinity,
    retry: false,
  });
  return isError ? false : data?.uploads;
};
