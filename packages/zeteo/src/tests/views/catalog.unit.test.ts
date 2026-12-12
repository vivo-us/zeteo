// @module-tag unit
// @module-tag platform
import { columnView, originView, tableView } from "../../views/catalog.js";
import { describe, expect, it } from "vitest";
import type {
  SourceColumn,
  SourceTable,
} from "../../../prisma/generated/client/index.js";

describe("originView", () => {
  it("gives a Sheets origin in snake_case with its link", () => {
    expect(
      originView({
        origin: {
          kind: "google-sheets",
          spreadsheetId: "abc",
          spreadsheetTitle: "Budget",
          sheetId: 7,
          headerRow: 0,
        },
      })
    ).toEqual({
      kind: "google-sheets",
      spreadsheetId: "abc",
      spreadsheetTitle: "Budget",
      url: "https://docs.google.com/spreadsheets/d/abc/edit#gid=7",
      tabId: 7,
    });
  });

  it("gives a Sheets origin's tab title when it is kept", () => {
    expect(
      originView({
        origin: {
          kind: "google-sheets",
          spreadsheetId: "abc",
          spreadsheetTitle: "Budget",
          sheetId: 7,
          headerRow: 0,
          tabTitle: "FBA Inventory Master",
        },
      })
    ).toMatchObject({ tabId: 7, tabTitle: "FBA Inventory Master" });
  });

  it("gives a file's origin as it is and a merged one as its member count", () => {
    expect(originView({ origin: { kind: "file", filename: "a.csv" } })).toEqual(
      { kind: "file", filename: "a.csv" }
    );
    expect(
      originView({
        origin: {
          kind: "merged",
          definition: {
            labelColumnId: "l",
            members: [
              { tableId: "a", label: "A" },
              { tableId: "b", label: "B" },
            ],
            columns: [],
          },
        },
      })
    ).toEqual({ kind: "merged", members: 2 });
    expect(originView({ origin: null })).toBeNull();
  });

  it("gives a file's worksheet as tabTitle, only when it is known", () => {
    expect(
      originView({ origin: { kind: "file", filename: "a.xlsx", sheet: "S" } })
    ).toEqual({ kind: "file", filename: "a.xlsx", tabTitle: "S" });
    expect(originView({ origin: { kind: "file", filename: "a.csv" } })).toEqual(
      { kind: "file", filename: "a.csv" }
    );
  });
});

describe("managed table and column views", () => {
  const baseTable = {
    id: "t1",
    sourceId: "s1",
    schemaName: "zu_1",
    name: "orders",
    kind: "table",
    description: null,
    lastSeenAt: new Date(0),
    missingSince: null,
    rowCount: null,
    lastSyncedAt: null,
    lastSyncError: null,
  };

  it("gives a managed table's key and strategy, and null for any other", () => {
    const managed = {
      ...baseTable,
      origin: {
        kind: "managed",
        primaryKeyColumnId: "c1",
        keyStrategy: "uuid",
      },
    } as unknown as SourceTable;
    expect(tableView(managed).managed).toEqual({
      primaryKeyColumnId: "c1",
      keyStrategy: "uuid",
    });
    const file = {
      ...baseTable,
      origin: { kind: "file", filename: "a.csv" },
    } as unknown as SourceTable;
    expect(tableView(file).managed).toBeNull();
  });

  it("gives a managed column's definition without its system flag, and null otherwise", () => {
    const base = {
      id: "c1",
      name: "status",
      type: "text",
      nativeType: "text",
      nullable: false,
      position: 1,
      isPrimaryKey: false,
      description: null,
      originalName: null,
      missingSince: null,
    };
    const managed = {
      ...base,
      managed: {
        type: "text",
        unique: false,
        default: { value: "open" },
        enumValues: ["open", "closed"],
        system: false,
      },
    } as unknown as SourceColumn;
    expect(columnView(managed).managed).toEqual({
      type: "text",
      unique: false,
      default: { value: "open" },
      enumValues: ["open", "closed"],
    });
    expect(
      columnView({ ...base, managed: null } as unknown as SourceColumn).managed
    ).toBeNull();
  });
});
