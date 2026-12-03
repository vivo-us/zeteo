// Field for field the server's `calendarView`.

export interface Holiday {
  date: string;
  name: string;
}

/** `workingDays` are ISO weekdays: 1 Monday to 7 Sunday. */
export interface Calendar {
  workingDays: number[];
  holidays: Holiday[];
  fiscalYearStartMonth: number;
  timeZone: string;
  updatedAt: string | null;
}

/** What `PUT /v1/calendar` takes: the whole calendar. */
export type CalendarBody = Omit<Calendar, "updatedAt">;
