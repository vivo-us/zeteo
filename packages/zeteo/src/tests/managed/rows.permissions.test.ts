// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createManagedTable } from "../../managed/service.js";
import { insertRows, updateRow } from "../../managed/rows.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import { startV1Routes } from "../support/v1App.js";
import { AppError } from "../../utils/errors.js";
import { randomUUID } from "crypto";
import {
  callerOf,
  columnIdOf,
  grantOn,
  newUploadSource,
  writerCaller,
} from "../support/managed.js";

// A write grant is of every column, so a writer always reads every column.
// Should the grants a write sees ever leave a column out, the write still may
// not name it: the access view is narrowed here to show that.
const hidden = vi.hoisted(() => ({ tableId: "", columnId: "" }));
vi.mock("../../grants/access.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../grants/access.js")>();
  return {
    ...actual,
    loadAccess: async (...args: Parameters<typeof actual.loadAccess>) => {
      const access = await actual.loadAccess(...args);
      return {
        ...access,
        tableAccess: (tableId: string) => {
          const held = access.tableAccess(tableId);
          if (tableId !== hidden.tableId || held === undefined) return held;
          const ids =
            held === "all" ? new Set<string>(allColumnIds) : new Set(held);
          ids.delete(hidden.columnId);
          return ids;
        },
      };
    },
  };
});

const ownerId = randomUUID();
const owner = callerOf(ownerId);
const writer = writerCaller();
let sourceId: string;
let tableId: string;
let allColumnIds: string[] = [];

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) {
      return { status: err.statusCode, code: err.code, ...err.details };
    }
    throw err;
  }
  throw new Error("expected a failure");
};

let app: Awaited<ReturnType<typeof startV1Routes>>;
beforeAll(async () => {
  app = await startV1Routes();
  sourceId = await newUploadSource(owner);
  const table = await createManagedTable(
    { actorId: ownerId, caller: owner },
    sourceId,
    {
      name: "items",
      primaryKey: "code",
      columns: [
        { name: "code", type: "text", nullable: false, unique: false },
        { name: "qty", type: "number", nullable: true, unique: false },
      ],
    }
  );
  tableId = table.id;
  allColumnIds = table.columns.map((c) => c.id);
  hidden.tableId = tableId;
  hidden.columnId = await columnIdOf(tableId, "qty");
  await grantOn(tableId, writer.userId, ownerId, { canWrite: true });
});
afterAll(async () => {
  await removeUploadSourcesOf([ownerId]);
  await app.close();
});

describe("a write names only columns the caller may read", () => {
  it("is unknown_column for a column outside the caller's grants, on insert and update", async () => {
    expect(
      await failure(
        insertRows(writer, sourceId, tableId, [{ code: "a", qty: 1 }])
      )
    ).toMatchObject({ status: 422, code: "unknown_column", column: "qty" });
    await insertRows(writer, sourceId, tableId, [{ code: "a" }]);
    expect(
      await failure(updateRow(writer, sourceId, tableId, "a", { qty: 1 }))
    ).toMatchObject({ status: 422, code: "unknown_column", column: "qty" });
  });
});
