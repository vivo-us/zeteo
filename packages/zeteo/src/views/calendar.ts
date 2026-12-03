import type { StoredCalendar } from "../calendar/service.js";

export const calendarView = ({ calendar, updatedAt }: StoredCalendar) => ({
  workingDays: [...calendar.workingDays],
  holidays: [...calendar.holidays]
    .map(([date, name]) => ({ date, name }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
  fiscalYearStartMonth: calendar.fiscalYearStartMonth,
  timeZone: calendar.timeZone,
  updatedAt: updatedAt ? updatedAt.toISOString() : null,
});

export type CalendarView = ReturnType<typeof calendarView>;
