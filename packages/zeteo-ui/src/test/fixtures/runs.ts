import type { Run } from "@/types/runs";

export const RUN_ID = "a1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
export const RUN_USER_ID = "b1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";

export const makeRun = (over: Partial<Run> = {}): Run => ({
  id: RUN_ID,
  userId: RUN_USER_ID,
  sourceId: "5f0c8f0e-1c7a-4a53-9d0e-6a3b1f2c4d55",
  entryPoint: "api",
  query: { from: "orders", limit: 10 },
  durationMs: 1500,
  rowCount: 10,
  outcome: "ok",
  errorCode: null,
  truncated: false,
  createdAt: "2026-11-01T10:00:00.000Z",
  ...over,
});
