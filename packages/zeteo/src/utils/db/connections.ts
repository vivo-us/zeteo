import type { Connection } from "../../../prisma/generated/client/index.js";
import { prisma, type Prisma } from "./prisma.js";

export const findByProvider = (provider: string): Promise<Connection | null> =>
  prisma.connection.findUnique({ where: { provider } });

/** The row's sealed settings and stamps, for showing the connection without opening its key. */
export const findView = (
  provider: string
): Promise<Pick<
  Connection,
  "sealedSettings" | "updatedAt" | "updatedBy"
> | null> =>
  prisma.connection.findUnique({
    where: { provider },
    select: { sealedSettings: true, updatedAt: true, updatedBy: true },
  });

/** When the provider's connection last changed, or null when none is set. */
export const findStamp = async (provider: string): Promise<Date | null> =>
  (
    await prisma.connection.findUnique({
      where: { provider },
      select: { updatedAt: true },
    })
  )?.updatedAt ?? null;

/** Replaces the provider's connection, creating it when there is none. */
export const upsert = (
  provider: string,
  sealedSettings: Prisma.InputJsonValue,
  updatedBy: string,
  tx?: Prisma.TransactionClient
): Promise<Connection> => {
  const c: Prisma.TransactionClient = tx ?? prisma;
  return c.connection.upsert({
    where: { provider },
    create: { provider, sealedSettings, updatedBy },
    update: { sealedSettings, updatedBy },
  });
};
