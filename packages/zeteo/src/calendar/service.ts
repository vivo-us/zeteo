import { DEFAULT_CALENDAR, type Calendar, type Weekday } from "./calendar.js";
import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { onInvalidate } from "../utils/invalidation.js";
import type { Prisma } from "../utils/db/prisma.js";
import { audit } from "../utils/transaction.js";
import { db } from "../utils/db/index.js";

export interface CalendarInput {
  workingDays: Weekday[];
  holidays: { date: string; name: string }[];
  fiscalYearStartMonth: number;
  timeZone: string;
}

/** A calendar as stored, with its change time; null `updatedAt` is the defaults. */
export interface StoredCalendar {
  calendar: Calendar;
  updatedAt: Date | null;
}

const RESOURCE_TYPE = "calendar";
/** The calendar has no id of its own: one per deployment. */
const RESOURCE_ID = "calendar";

const CACHE_TTL_MS = 30_000;

let cached: { at: number; value: StoredCalendar } | null = null;

/** Drops this process's cached calendar; announced after a change, so every pod does. */
export const clearCalendarCache = (): void => {
  cached = null;
};
onInvalidate("calendar", clearCalendarCache);

const readStored = async (): Promise<StoredCalendar> => {
  const stored = await db.calendar.load();
  if (!stored) return { calendar: DEFAULT_CALENDAR, updatedAt: null };
  const { calendar, holidays } = stored;
  return {
    calendar: {
      workingDays: calendar.workingDays as Weekday[],
      holidays: new Map(
        holidays.map((h) => [h.date.toISOString().slice(0, 10), h.name])
      ),
      fiscalYearStartMonth: calendar.fiscalYearStartMonth,
      timeZone: calendar.timeZone,
    },
    updatedAt: calendar.updatedAt,
  };
};

/**
 * The calendar with its change time, cached in this process for 30 seconds. A
 * change is announced to every pod (`announce("calendar")`), which drops its
 * copy at once; one that missed it shows the change within the 30 seconds.
 */
export const loadStoredCalendar = async (): Promise<StoredCalendar> => {
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
  const value = await readStored();
  cached = { at: Date.now(), value };
  return value;
};

export const loadCalendar = async (): Promise<Calendar> =>
  (await loadStoredCalendar()).calendar;

/**
 * Replaces the whole calendar: the one row and every holiday. The caller
 * opens `tx` and calls `announce("calendar")` once it commits.
 */
export const replaceCalendar = async (
  tx: Prisma.TransactionClient,
  input: CalendarInput,
  actorId: string
): Promise<void> => {
  const workingDays = [...new Set(input.workingDays)].sort((a, b) => a - b);
  await db.calendar.replace(
    {
      workingDays,
      fiscalYearStartMonth: input.fiscalYearStartMonth,
      timeZone: input.timeZone,
      updatedBy: actorId,
      updatedAt: new Date(),
    },
    input.holidays.map((h) => ({
      date: new Date(`${h.date}T00:00:00.000Z`),
      name: h.name,
    })),
    tx
  );
  audit(tx, {
    action: AUDIT_EVENTS.calendarUpdated,
    resourceType: RESOURCE_TYPE,
    resourceId: RESOURCE_ID,
    actorId,
    metadata: {
      workingDays,
      holidayCount: input.holidays.length,
      fiscalYearStartMonth: input.fiscalYearStartMonth,
      timeZone: input.timeZone,
    },
  });
};
