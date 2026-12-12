// @module-tag int
// @module-tag platform
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createManagedTable } from "../../managed/service.js";
import { createRelation } from "../../managed/foreignKeys.js";
import { insertRows, updateRow } from "../../managed/rows.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import { schemaFor } from "../../uploads/storage.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { AppError } from "../../utils/errors.js";
import { randomUUID } from "crypto";
import {
  callerOf,
  columnIdOf,
  grantOn,
  insertRows as seedRows,
  newUploadSource,
  selectAll,
  writerCaller,
} from "../support/managed.js";

// A foreign key value is checked as the caller: a parent row hidden by their
// read reach, a parent table they hold no grant on and a missing parent all
// answer the same 422 reference_not_found.

const ownerId = randomUUID();
const owner = callerOf(ownerId);
let sourceId: string;
let customersId: string;
let ordersId: string;
let regionsId: string;

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) {
      return {
        status: err.statusCode,
        code: err.code,
        message: err.message,
        ...err.details,
      };
    }
    throw err;
  }
  throw new Error("expected a failure");
};

let app: Awaited<ReturnType<typeof startV1Routes>>;
beforeAll(async () => {
  app = await startV1Routes();
  sourceId = await newUploadSource(owner);
  const actor = { actorId: ownerId, caller: owner };
  customersId = (
    await createManagedTable(actor, sourceId, {
      name: "customers",
      primaryKey: "code",
      columns: [{ name: "code", type: "text", nullable: false, unique: false }],
    })
  ).id;
  ordersId = (
    await createManagedTable(actor, sourceId, {
      name: "orders",
      columns: [
        { name: "customer", type: "text", nullable: true, unique: false },
        { name: "qty", type: "number", nullable: true, unique: false },
        { name: "region", type: "text", nullable: true, unique: false },
      ],
    })
  ).id;
  regionsId = (
    await createManagedTable(actor, sourceId, {
      name: "regions",
      primaryKey: "code",
      columns: [{ name: "code", type: "text", nullable: false, unique: false }],
    })
  ).id;
  await createRelation(
    sourceId,
    {
      name: "customer",
      fromTableId: ordersId,
      fromColumns: ["customer"],
      toTableId: customersId,
      toColumns: ["code"],
      toMany: false,
    },
    ownerId
  );
  await createRelation(
    sourceId,
    {
      name: "region",
      fromTableId: ordersId,
      fromColumns: ["region"],
      toTableId: regionsId,
      toColumns: ["code"],
      toMany: false,
    },
    ownerId
  );
  await seedRows(sourceId, "regions", [{ code: "north" }]);
  await seedRows(sourceId, "customers", [
    { code: "visible" },
    { code: "hidden" },
  ]);
});
afterEach(async () => {
  await prisma.grant.deleteMany({
    where: {
      ownerGrant: false,
      tableId: { in: [customersId, ordersId, regionsId] },
    },
  });
  await prisma.$executeRawUnsafe(
    `DELETE FROM "${schemaFor(sourceId)}"."orders"`
  );
});
afterAll(async () => {
  await removeUploadSourcesOf([ownerId]);
  await app.close();
});

/** A writer of orders who reads only the customer `visible`. */
const limitedWriter = async () => {
  const caller = writerCaller();
  await grantOn(ordersId, caller.userId, ownerId, { canWrite: true });
  await grantOn(customersId, caller.userId, ownerId, {
    rowAccess: "rule",
    rule: { [await columnIdOf(customersId, "code")]: { eq: "visible" } },
  });
  return caller;
};

const order = (customer: string | null) => [{ customer, qty: 1 }];

describe("checkReferences", () => {
  it("answers a hidden parent exactly as a missing one", async () => {
    const caller = await limitedWriter();
    const hidden = await failure(
      insertRows(caller, sourceId, ordersId, order("hidden"))
    );
    const missing = await failure(
      insertRows(caller, sourceId, ordersId, order("nobody"))
    );
    expect(hidden).toMatchObject({
      status: 422,
      code: "reference_not_found",
      column: "customer",
    });
    expect(hidden).toEqual(missing);
    expect(await selectAll(sourceId, "orders")).toHaveLength(0);
  });

  it("with two foreign keys, a hidden parent and a missing one still answer the same", async () => {
    const caller = await limitedWriter();
    await grantOn(regionsId, caller.userId, ownerId);
    const probe = (customer: string) =>
      failure(
        insertRows(caller, sourceId, ordersId, [
          { customer, region: "nowhere" },
        ])
      );
    const hidden = await probe("hidden");
    expect(hidden).toMatchObject({
      status: 422,
      code: "reference_not_found",
      column: "customer",
    });
    expect(hidden).toEqual(await probe("nobody"));
    expect(
      await failure(
        insertRows(caller, sourceId, ordersId, [
          { customer: "visible", region: "nowhere" },
        ])
      )
    ).toMatchObject({ code: "reference_not_found", column: "region" });
    await insertRows(caller, sourceId, ordersId, [
      { customer: "visible", region: "north" },
    ]);
  });

  it("lets a visible parent and a null through", async () => {
    const caller = await limitedWriter();
    const rows = await insertRows(caller, sourceId, ordersId, [
      { customer: "visible" },
      { customer: "visible" },
      { customer: null },
    ]);
    expect(rows).toHaveLength(3);
  });

  it("treats a parent table without any grant as hiding every row", async () => {
    const caller = writerCaller();
    await grantOn(ordersId, caller.userId, ownerId, { canWrite: true });
    expect(
      await failure(insertRows(caller, sourceId, ordersId, order("visible")))
    ).toMatchObject({ status: 422, code: "reference_not_found" });
  });

  it("checks a PATCH only when it writes the foreign key", async () => {
    // The owner wrote a row naming the hidden customer.
    await seedRows(sourceId, "orders", [{ customer: "hidden", qty: 1 }]);
    const [stored] = await selectAll(sourceId, "orders");
    const key = String(stored!.id);
    const caller = await limitedWriter();
    expect(
      (await updateRow(caller, sourceId, ordersId, key, { qty: 2 })).row.qty
    ).toBe("2");
    expect(
      await failure(
        updateRow(caller, sourceId, ordersId, key, { customer: "hidden" })
      )
    ).toMatchObject({ status: 422, code: "reference_not_found" });
    expect(
      (
        await updateRow(caller, sourceId, ordersId, key, {
          customer: "visible",
        })
      ).row.customer
    ).toBe("visible");
  });
});
