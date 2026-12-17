import { addDays, demoWeekStart, isoWeekday, sameWeek, weekStart, type IsoDate } from "@/lib/rules";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** The two weeks the board can show: This week and Next week (their Mondays). */
export function boardWeeks(today: IsoDate): { thisWeek: IsoDate; nextWeek: IsoDate } {
  const thisWeek = weekStart(today);
  return { thisWeek, nextWeek: addDays(thisWeek, 7) };
}

const day = (d: IsoDate) => Number(d.slice(8, 10));
const month = (d: IsoDate) => MONTHS[Number(d.slice(5, 7)) - 1];

/** "14–20 December", or "28 December–3 January" across months. */
export function weekRange(monday: IsoDate): string {
  const sunday = addDays(monday, 6);
  return month(monday) === month(sunday)
    ? `${day(monday)}–${day(sunday)} ${month(sunday)}`
    : `${day(monday)} ${month(monday)}–${day(sunday)} ${month(sunday)}`;
}

/**
 * The week the board opens on. A real Household opens on This week. A Demo
 * household opens on its demo week: the week `demoWeekStart` gives for today,
 * unless only the other visible week has Chores (the demo was made earlier in
 * the week, before Friday moved the demo week on).
 */
export function initialWeek(input: { isDemo: boolean; today: IsoDate; choreDates: readonly IsoDate[] }): IsoDate {
  const { thisWeek, nextWeek } = boardWeeks(input.today);
  if (!input.isDemo) return thisWeek;
  const preferred = demoWeekStart(input.today);
  const other = preferred === thisWeek ? nextWeek : thisWeek;
  const has = (w: IsoDate) => input.choreDates.some((d) => sameWeek(d, w));
  return !has(preferred) && has(other) ? other : preferred;
}

/** "Thu 17 Dec". */
export function shortDate(date: IsoDate): string {
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][isoWeekday(date) - 1];
  return `${weekday} ${day(date)} ${month(date).slice(0, 3)}`;
}
