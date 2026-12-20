import { isoWeekday, type IsoDate } from "@/lib/rules";

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** The longest gap a custom Schedule may repeat on. */
export const MAX_INTERVAL_WEEKS = 52;

export interface Recurrence {
  startsOn: IsoDate;
  /** ISO weekdays, ascending, no repeats. */
  weekdays: readonly number[];
  /** Repeats every this many weeks, counted from the Monday of the start date's week. */
  intervalWeeks: number;
  /** A Rotation group in turn order, or null for everyone (a general Rotation). */
  members: readonly string[] | null;
}

/**
 * Whether a Schedule needs Household Pro (spec 5): anything beyond a weekly
 * Schedule on its start date's weekday with everyone taking turns. The
 * database (create_schedule) decides the same way and is what enforces it.
 */
export function isCustomSchedule({ startsOn, weekdays, intervalWeeks, members }: Recurrence): boolean {
  return members !== null || intervalWeeks !== 1 || weekdays.length !== 1 || weekdays[0] !== isoWeekday(startsOn);
}

function list(items: readonly string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** "Every Wednesday", "Every Mon and Thu", "Every 2 weeks on Mon, Wed and Fri". */
export function describeRecurrence(weekdays: readonly number[], intervalWeeks: number): string {
  const days = [...weekdays].sort((a, b) => a - b);
  const names = days.length === 1 ? [WEEKDAY_NAMES[days[0] - 1]] : days.map((d) => WEEKDAY_SHORT[d - 1]);
  if (intervalWeeks === 1) return days.length === 7 ? "Every day" : `Every ${list(names)}`;
  return `Every ${intervalWeeks} weeks on ${days.length === 7 ? "every day" : list(names)}`;
}
