import { CUSTOMERS_ID, ORDERS_ID } from "@/testing/fixtures/tables";
import type { Relation } from "@/types/relations";

export const makeRelation = (over: Partial<Relation> = {}): Relation => ({
  id: "d1111111-1c7a-4a53-9d0e-6a3b1f2c4d01",
  name: "customer",
  fromTableId: ORDERS_ID,
  fromColumns: ["customer_id"],
  toTableId: CUSTOMERS_ID,
  toColumns: ["id"],
  toMany: false,
  origin: "declared",
  missingSince: null,
  ...over,
});
