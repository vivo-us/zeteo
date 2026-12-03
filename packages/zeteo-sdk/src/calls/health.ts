import { fromResponse, sendRaw, type CallContext } from "../send.js";
import type { HealthStatus } from "../types/common.js";
import type { OPERATIONS } from "../operations.js";
import { ZeteoError } from "../errors.js";

const isHealth = (body: unknown): body is HealthStatus =>
  typeof body === "object" &&
  body !== null &&
  typeof (body as { status?: unknown }).status === "string";

// The probes are public: no Authorization, no service token, never retried.
const probe = async (
  ctx: CallContext,
  op: keyof typeof OPERATIONS
): Promise<HealthStatus> => {
  const response = await sendRaw(ctx, {
    op,
    anonymous: true,
    once: true,
    acceptStatus: [503],
  });
  if (isHealth(response.data)) return response.data;
  const error = fromResponse(response);
  if (response.status === 503) throw error;
  throw new ZeteoError("@zeteo-io/sdk: the health response had no status", {
    status: response.status,
    code: "invalid_response",
    requestId: error.requestId,
  });
};

export const healthCalls = (ctx: CallContext) => ({
  /** Whether the process is up; checks no dependency. */
  live: (): Promise<HealthStatus> => probe(ctx, "getLiveness"),
  /** Whether the process takes requests: `draining` (a 503) while it shuts down. */
  ready: (): Promise<HealthStatus> => probe(ctx, "getReadiness"),
});
