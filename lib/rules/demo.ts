import { addDays, isoWeekday, weekStart, type IsoDate } from "./dates";

/**
 * The Monday of the demo week for a demo created or reset on `today` (the
 * browser's local date): this week Monday to Thursday, next week Friday to
 * Sunday.
 */
export function demoWeekStart(today: IsoDate): IsoDate {
  const monday = weekStart(today);
  return isoWeekday(today) <= 4 ? monday : addDays(monday, 7);
}
