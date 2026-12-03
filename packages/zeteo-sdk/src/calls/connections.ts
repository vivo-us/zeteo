import { sendVersioned, type CallContext } from "../send.js";
import type { UpdateOptions, WithVersion } from "../etag.js";
import type {
  GoogleConnection,
  PutGoogleConnectionRequest,
} from "../types/uploads.js";

export const connectionsCalls = (ctx: CallContext) => ({
  google: {
    /** Who Zeteo signs in to Google as, with the connection's `version`. */
    get: (): Promise<WithVersion<GoogleConnection>> =>
      sendVersioned(ctx, { op: "getGoogleConnection" }),
    /** Replaces the service-account key. */
    put: (
      body: PutGoogleConnectionRequest,
      options?: UpdateOptions
    ): Promise<WithVersion<GoogleConnection>> =>
      sendVersioned(ctx, {
        op: "putGoogleConnection",
        body,
        once: true,
        ifMatch: options?.ifMatch,
      }),
  },
});
