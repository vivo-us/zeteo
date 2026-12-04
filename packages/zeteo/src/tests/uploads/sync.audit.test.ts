// @module-tag int
// @module-tag platform
import { initializeTereo, stopTereo } from "../../utils/tereo.js";
import { SYSTEM_USER_ID } from "../../definitions/systemUser.js";
import { createUploadSource } from "../../uploads/service.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import type { Caller } from "../../middleware/auth.js";
import { syncSource } from "../../uploads/sync.js";
import { auditRows } from "../support/sources.js";
import { prisma } from "../../utils/db/prisma.js";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  UPLOADS_WRITE,
} from "../../definitions/tereoDeclaration.js";
import {
  FakeSpreadsheet,
  serveSheets,
  stageFakeSheet,
  type FakeTab,
} from "../support/googleSheets.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const google = vi.hoisted(() => ({
  getSpreadsheet: vi.fn(),
  googleClient: vi.fn(),
}));

vi.mock("../../google/handler.js", () => ({
  googleClient: () => google.googleClient(),
  sheetsApi: {
    getSpreadsheet: (...args: unknown[]) => google.getSpreadsheet(...args),
  },
  stopGoogleHandler: vi.fn(),
}));

const ownerId = randomUUID();
const owner: Caller = {
  userId: ownerId,
  organizationId: null,
  permissions: [DATA_READ, UPLOADS_WRITE],
  isServiceAccount: false,
};

const sheets = new Map<string, FakeSpreadsheet>();

beforeAll(() => initializeTereo());
beforeEach(() => {
  serveSheets(google, sheets);
});
afterEach(async () => {
  sheets.clear();
  await removeUploadSourcesOf([ownerId]);
});
afterAll(async () => {
  await prisma.source.deleteMany({ where: { createdBy: ownerId } });
  await stopTereo();
});

const costs = (): FakeTab => ({
  sheetId: 1,
  title: "Costs",
  rows: [
    ["item", "amount"],
    ["rent", "1200"],
  ],
});

const makeSource = async (tabs: FakeTab[]) => {
  const sheet = new FakeSpreadsheet(`sheet-${randomUUID()}`, tabs);
  sheets.set(sheet.id, sheet);
  const staged = await stageFakeSheet(ownerId, sheet);
  const view = await createUploadSource(owner, {
    type: "upload",
    stagingId: staged.stagingId,
    name: "Book",
    tables: tabs.map((t) => ({ key: `sheet:${t.sheetId}` })),
  });
  return { sheet, id: view.id };
};

const syncEntries = async (sourceId: string) =>
  (await auditRows(sourceId))
    .map((r) => r.payload)
    .filter((p) => p.metadata?.event === "zeteo.source.table_synced");

describe("syncSource audit", () => {
  it("audits each table it reloads and each it marks missing, as the actor", async () => {
    const { sheet, id } = await makeSource([
      costs(),
      { sheetId: 2, title: "Notes", rows: [["note"], ["hello"]] },
    ]);
    sheet.tab(1).rows.push(["food", "300"], ["fuel", "80"]);
    sheet.tabs = sheet.tabs.filter((t) => t.sheetId !== 2);

    await syncSource(id, SYSTEM_USER_ID);

    const entries = await syncEntries(id);
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "UPDATE",
          userId: SYSTEM_USER_ID,
          metadata: expect.objectContaining({
            type: "upload",
            outcome: "synced",
            table: expect.objectContaining({ name: "costs", rowCount: 3 }),
          }),
        }),
        expect.objectContaining({
          userId: SYSTEM_USER_ID,
          metadata: expect.objectContaining({
            outcome: "missing",
            table: expect.objectContaining({ name: "notes" }),
          }),
        }),
      ])
    );
    // Never the cells.
    expect(JSON.stringify(entries)).not.toContain("fuel");
  });

  it("audits nothing for a table whose sync failed", async () => {
    const { sheet, id } = await makeSource([costs()]);
    sheet.tab(1).rows.push(["food", "lots"]);

    await expect(syncSource(id, ownerId)).rejects.toMatchObject({
      code: "cast_failed",
    });

    expect(await syncEntries(id)).toEqual([]);
  });
});
