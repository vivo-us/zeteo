import type { Column, Table, TableDetail } from "@/types/tables";

export const ORDERS_ID = "a1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
export const CUSTOMERS_ID = "a2222222-1c7a-4a53-9d0e-6a3b1f2c4d02";
export const GONE_ID = "a3333333-1c7a-4a53-9d0e-6a3b1f2c4d03";

export const makeTable = (over: Partial<Table> = {}): Table => ({
  id: ORDERS_ID,
  sourceId: "5f0c8f0e-1c7a-4a53-9d0e-6a3b1f2c4d55",
  schemaName: "public",
  name: "orders",
  kind: "table",
  description: "Customer orders",
  lastSeenAt: "2026-11-01T10:00:00.000Z",
  missingSince: null,
  rowCount: null,
  lastLoadedAt: null,
  ...over,
});

export const makeColumn = (over: Partial<Column> = {}): Column => ({
  id: "c0000000-1c7a-4a53-9d0e-6a3b1f2c4d01",
  name: "id",
  type: "integer",
  nativeType: "integer",
  nullable: false,
  position: 1,
  isPrimaryKey: true,
  description: null,
  missingSince: null,
  originalName: null,
  ...over,
});

export const makeTableDetail = (
  over: Partial<TableDetail> = {}
): TableDetail => ({
  ...makeTable(),
  columns: [
    makeColumn(),
    makeColumn({
      id: "c0000000-1c7a-4a53-9d0e-6a3b1f2c4d02",
      name: "customer_id",
      position: 2,
      isPrimaryKey: false,
      description: "Who ordered",
    }),
    makeColumn({
      id: "c0000000-1c7a-4a53-9d0e-6a3b1f2c4d03",
      name: "note",
      type: "text",
      nativeType: "text",
      nullable: true,
      position: 3,
      isPrimaryKey: false,
    }),
  ],
  relations: [],
  ...over,
});
