import { SHEET_ID } from "@/testing/fixtures/upload";
import type {
  PreviewTable,
  Staging,
} from "@/features/sources/upload/api/types";

export const STAGING_ID = "f5555555-1c7a-4a53-9d0e-6a3b1f2c4d05";

export const makePreviewTable = (
  over: Partial<PreviewTable> = {}
): PreviewTable => ({
  key: "sheet:Orders",
  name: "orders",
  kind: "sheet",
  headerRow: 0,
  rowCount: 3,
  columns: [
    {
      index: 0,
      name: "region",
      originalName: "Region",
      type: "text",
      samples: ["North", "South"],
    },
    {
      index: 1,
      name: "zip",
      originalName: "ZIP",
      type: "number",
      samples: ["1000", "2000"],
    },
  ],
  warnings: [],
  ...over,
});

export const makeStaging = (tables?: PreviewTable[]): Staging => ({
  stagingId: STAGING_ID,
  expiresAt: "2026-11-17T12:00:00.000Z",
  tables: tables ?? [
    makePreviewTable(),
    makePreviewTable({
      key: "sheet:Notes",
      name: "notes",
      columns: [
        {
          index: 0,
          name: "note",
          originalName: "Note",
          type: "text",
          samples: ["hello"],
        },
      ],
      warnings: ['Column "note" has no values in its first rows.'],
    }),
  ],
});

/** What `POST /v1/uploads/links` answers. */
export const makeSheetStaging = (tables?: PreviewTable[]) => ({
  ...makeStaging(tables),
  spreadsheet: { id: SHEET_ID, title: "Budget 2027" },
});
