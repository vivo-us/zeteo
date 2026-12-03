import type { UploadStaging } from "../../../prisma/generated/client/index.js";
import { prisma, type Prisma } from "./prisma.js";

/** The unexpired staging of `id` that `ownerId` owns, or null. */
export const findOwned = (
  id: string,
  ownerId: string,
  now: Date
): Promise<UploadStaging | null> =>
  prisma.uploadStaging.findFirst({
    where: { id, ownerId, expiresAt: { gt: now } },
  });

export const findById = (id: string): Promise<UploadStaging | null> =>
  prisma.uploadStaging.findUnique({ where: { id } });

/** Up to `take` stagings expired at `now`, the longest expired first. */
export const listExpired = (
  now: Date,
  take: number
): Promise<UploadStaging[]> =>
  prisma.uploadStaging.findMany({
    where: { expiresAt: { lte: now } },
    take,
    orderBy: { expiresAt: "asc" },
  });

export const deleteById = async (id: string): Promise<void> => {
  await prisma.uploadStaging.deleteMany({ where: { id } });
};

/** When each unexpired staging of the owner expires, soonest first. */
export const listHeldExpiries = async (
  ownerId: string,
  now: Date,
  tx?: Prisma.TransactionClient
): Promise<Date[]> => {
  const c: Prisma.TransactionClient = tx ?? prisma;
  const held = await c.uploadStaging.findMany({
    where: { ownerId, expiresAt: { gt: now } },
    select: { expiresAt: true },
    orderBy: { expiresAt: "asc" },
  });
  return held.map((h) => h.expiresAt);
};

/** Whether a staging row names the staging table. */
export const namesTable = async (stagingTable: string): Promise<boolean> =>
  (await prisma.uploadStaging.findFirst({
    where: { tables: { array_contains: [{ stagingTable }] } },
    select: { id: true },
  })) !== null;

/** Takes the owner's staging lock for the transaction: stagings of one owner are recorded one at a time. */
export const lockOwner = async (
  ownerId: string,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`zeteo:upload-stagings:${ownerId}`}, 0))`;
};

export const create = (
  data: {
    ownerId: string;
    kind: string;
    vendorFileId?: string;
    preview: Prisma.InputJsonValue;
    tables: Prisma.InputJsonValue;
    expiresAt: Date;
  },
  tx?: Prisma.TransactionClient
): Promise<UploadStaging> => {
  const c: Prisma.TransactionClient = tx ?? prisma;
  return c.uploadStaging.create({ data });
};
