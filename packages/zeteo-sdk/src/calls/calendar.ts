import type { Calendar, CalendarInput } from "../types/calendar.js";
import { readModifyWrite, type ModifyOptions } from "../modify.js";
import { sendVersioned, type CallContext } from "../send.js";
import type { UpdateOptions, WithVersion } from "../etag.js";

export const calendarCalls = (ctx: CallContext) => {
  const get = (): Promise<WithVersion<Calendar>> =>
    sendVersioned(ctx, { op: "getCalendar" });
  const replace = (
    body: CalendarInput,
    options?: UpdateOptions
  ): Promise<WithVersion<Calendar>> =>
    sendVersioned(ctx, {
      op: "replaceCalendar",
      body,
      once: false,
      ifMatch: options?.ifMatch,
    });
  return {
    /** The calendar with its `version`, to send back as `ifMatch`. */
    get,
    /** Replaces the whole calendar, so repeating it after a 5xx is harmless. */
    replace,
    /**
     * Reads the calendar, asks `change` for the whole calendar to write
     * (`replace` takes all of it) and writes it under `If-Match`, again on a
     * `412`.
     */
    modify: (
      change: (
        current: WithVersion<Calendar>
      ) => CalendarInput | null | undefined,
      options?: ModifyOptions
    ): Promise<WithVersion<Calendar>> =>
      readModifyWrite({ get, update: replace }, change, options),
  };
};
