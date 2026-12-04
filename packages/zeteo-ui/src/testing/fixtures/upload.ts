import type { TableOrigin } from "@/types/tables";
import type { Source } from "@/types/sources";
import { TEST_ME } from "@/testing/authMock";
import { makeSource } from "./sources";

export const FS_ID = "f1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
export const TABLE_ID = "f2222222-1c7a-4a53-9d0e-6a3b1f2c4d02";
export const AMOUNT_ID = "f3333333-1c7a-4a53-9d0e-6a3b1f2c4d03";
export const REGION_ID = "f4444444-1c7a-4a53-9d0e-6a3b1f2c4d04";

/** An upload source as `GET /v1/sources/:id` gives it. */
export const makeUploadSource = (over: Partial<Source> = {}): Source =>
  makeSource({
    id: FS_ID,
    slug: "q3-sales",
    name: "Q3 sales",
    type: "upload",
    settings: null,
    schemas: [],
    ownerId: TEST_ME.id,
    lastRefreshedAt: null,
    sizeBytes: 2_500_000,
    sizeMeasuredAt: null,
    shareCount: 2,
    createdAt: "2026-11-10T10:00:00.000Z",
    ...over,
  });

export interface UploadColumn {
  id: string;
  name: string;
  originalName: string | null;
  type: string;
  description: string | null;
  missing?: boolean;
}

/** An upload's table, from which the catalogue's answers are made. */
export interface UploadTable {
  id: string;
  name: string;
  description: string | null;
  rowCount: number;
  lastLoadedAt: string | null;
  missing?: boolean;
  origin?: TableOrigin;
  syncError?: { code: string; message: string } | null;
  columns: UploadColumn[];
}

export const ordersTable = (): UploadTable => ({
  id: TABLE_ID,
  name: "orders",
  description: "Orders of the quarter",
  rowCount: 1234,
  lastLoadedAt: "2026-11-15T09:30:00.000Z",
  columns: [
    {
      id: REGION_ID,
      name: "region",
      originalName: "Region",
      type: "text",
      description: null,
    },
    {
      id: AMOUNT_ID,
      name: "amount",
      originalName: "Amount (EUR)",
      type: "number",
      description: "Order total",
    },
  ],
});

/**
 * The catalogue's answers for an upload's tables (`GET /v1/sources/:id/tables`
 * and `.../tables/:tableId`) and the source itself (`GET /v1/sources/:id`);
 * undefined for any other URL.
 */
export const catalogueOf = (
  source: Source,
  tables: UploadTable[],
  url: string,
  config?: { params?: { includeMissing?: boolean } }
) => {
  const base = `/v1/sources/${source.id}/tables`;
  const tableOf = (t: UploadTable) => ({
    id: t.id,
    sourceId: source.id,
    schemaName: "zu_x",
    name: t.name,
    kind: "table" as const,
    description: t.description,
    lastSeenAt: "2026-11-15T09:30:00.000Z",
    missingSince: t.missing ? "2026-11-15T09:30:00.000Z" : null,
    rowCount: t.rowCount,
    lastLoadedAt: t.lastLoadedAt,
    ...(t.origin && { origin: t.origin }),
    ...(t.syncError !== undefined && { syncError: t.syncError }),
  });
  if (url === `/v1/sources/${source.id}`) return { data: source };
  if (url === base) {
    const listed = config?.params?.includeMissing
      ? tables
      : tables.filter((t) => !t.missing);
    return { data: { data: listed.map(tableOf), nextCursor: null } };
  }
  const table = tables.find((t) => url === `${base}/${t.id}`);
  if (!table) return undefined;
  return {
    data: {
      ...tableOf(table),
      columns: table.columns.map((c, i) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        nativeType: c.type,
        nullable: true,
        position: i + 1,
        isPrimaryKey: false,
        description: c.description,
        missingSince: c.missing ? "2026-11-15T09:30:00.000Z" : null,
        originalName: c.originalName,
      })),
      relations: [],
    },
  };
};

/**
 * A `get` mock for an upload's pages: `own` answers first (undefined to
 * pass), then the source and its catalogue, then an empty page.
 */
export const uploadGet =
  (
    source: () => Source = makeUploadSource,
    tables: () => UploadTable[] = () => [ordersTable()],
    own?: (url: string) => unknown
  ) =>
  async (url: string, config?: { params?: { includeMissing?: boolean } }) =>
    own?.(url) ??
    catalogueOf(source(), tables(), url, config) ?? {
      data: { data: [], nextCursor: null },
    };

export const SHEET_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
export { GOOGLE_CONNECTION, ROBOT_EMAIL } from "./google";

/** An upload source that has Google Sheets tables, as `GET /v1/sources/:id` gives its owner. */
export const makeSheetsSource = (over: Partial<Source> = {}): Source =>
  makeUploadSource({
    name: "Budget sheet",
    slug: "budget-sheet",
    lastRefreshedAt: "2026-11-18T08:00:00.000Z",
    sync: {
      intervalMinutes: 60,
      lastAttemptAt: "2026-11-18T08:00:00.000Z",
      failing: [],
      stale: false,
    },
    ...over,
  });

/** The origin of a table read from one tab of a spreadsheet. */
export const sheetOrigin = (
  spreadsheetId = SHEET_ID,
  spreadsheetTitle = "Budget 2027",
  tabTitle = "Orders"
): TableOrigin => ({
  kind: "google-sheets",
  spreadsheetId,
  spreadsheetTitle,
  url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
  tabId: 0,
  tabTitle,
});

/** The orders table, read from a Google Sheet. */
export const sheetsOrders = (over: Partial<UploadTable> = {}): UploadTable => ({
  ...ordersTable(),
  origin: sheetOrigin(),
  ...over,
});
