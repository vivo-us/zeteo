import { withTransaction } from "../../../utils/transaction.js";
import { validateBody } from "../../../utils/validateReq.js";
import type { Weekday } from "../../../calendar/calendar.js";
import { announce } from "../../../utils/invalidation.js";
import { calendarView } from "../../../views/calendar.js";
import { callerOf } from "../../../middleware/auth.js";
import { PutCalendarSchema } from "./schemas.js";
import type { Request, Response } from "express";
import {
  loadStoredCalendar,
  replaceCalendar,
} from "../../../calendar/service.js";

export const getCalendar = async (_req: Request, res: Response) => {
  res.status(200).json(calendarView(await loadStoredCalendar()));
};

export const putCalendar = async (req: Request, res: Response) => {
  const body = validateBody(PutCalendarSchema, req);
  const { userId } = callerOf(req);
  await withTransaction((tx) =>
    replaceCalendar(
      tx,
      { ...body, workingDays: body.workingDays as Weekday[] },
      userId
    )
  );
  await announce("calendar");
  res.status(200).json(calendarView(await loadStoredCalendar()));
};
