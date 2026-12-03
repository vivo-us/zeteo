import { prisma, type Prisma } from "./prisma.js";
import type {
  Calendar,
  CalendarHoliday,
} from "../../../prisma/generated/client/index.js";

/** The stored calendar and its holidays; null when none was ever saved. */
export const load = (): Promise<{
  calendar: Calendar;
  holidays: CalendarHoliday[];
} | null> =>
  // One snapshot, so a read cannot pair a new row with the old holidays.
  prisma.$transaction(
    async (tx) => {
      const calendar = await tx.calendar.findUnique({ where: { id: 1 } });
      if (!calendar) return null;
      const holidays = await tx.calendarHoliday.findMany({
        orderBy: { date: "asc" },
      });
      return { calendar, holidays };
    },
    { isolationLevel: "RepeatableRead" }
  );

/** Replaces the one calendar row and every holiday. */
export const replace = async (
  data: {
    workingDays: number[];
    fiscalYearStartMonth: number;
    timeZone: string;
    updatedBy: string;
    updatedAt: Date;
  },
  holidays: { date: Date; name: string }[],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.calendar.upsert({
    where: { id: 1 },
    create: { id: 1, ...data },
    update: data,
  });
  await tx.calendarHoliday.deleteMany();
  await tx.calendarHoliday.createMany({ data: holidays });
};
