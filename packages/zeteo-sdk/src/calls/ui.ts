import { send, type CallContext } from "../send.js";
import type { UiConfig } from "../types/common.js";

export const uiCalls = (ctx: CallContext) => ({
  /** The admin UI's settings; public, so sent with no token. `404` while the UI is not configured. */
  config: (): Promise<UiConfig> =>
    send(ctx, { op: "getUiConfig", anonymous: true }),
});
