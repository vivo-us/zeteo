import type { Source } from "@/types/sources";

export const SOURCE_ID = "5f0c8f0e-1c7a-4a53-9d0e-6a3b1f2c4d55";

export const makeSource = (over: Partial<Source> = {}): Source => ({
  id: SOURCE_ID,
  slug: "orders",
  name: "Orders DB",
  description: "",
  type: "postgres",
  settings: {
    host: "db.example.test",
    port: 5432,
    database: "orders",
    user: "reader",
    tls: "verify",
  },
  schemas: ["public"],
  timeoutMs: 30000,
  rowCap: 50000,
  exportEnabled: false,
  exportRowCap: 0,
  queryConcurrency: 5,
  exportConcurrency: 2,
  writableLoginAllowed: false,
  ownerId: null,
  status: "active",
  lastRefreshedAt: "2026-11-01T10:00:00.000Z",
  sizeBytes: 5_000_000,
  sizeMeasuredAt: "2026-11-01T10:00:00.000Z",
  shareCount: 0,
  createdAt: "2026-10-01T10:00:00.000Z",
  archivedAt: null,
  ...over,
});
