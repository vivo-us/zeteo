import { installConditionalRequests } from "./conditional";
import type { AxiosInstance } from "axios";
import { useApi } from "@tereo-io/react";

/** zeteo's name in the Tereo config's `apis`. It serves this UI, so its base is the page's origin. */
export const ZETEO_API = "zeteo";

/**
 * zeteo's API client: sends the access token and renews it, remembers the
 * ETag of what it reads and sends it with updates (`If-Match`), and gives
 * creates an `Idempotency-Key`. A stale update reloads what is on screen.
 */
export const useZeteoApi = (): AxiosInstance => {
  const api = useApi(ZETEO_API);
  installConditionalRequests(api);
  return api;
};
