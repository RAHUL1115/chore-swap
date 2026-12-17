import type { IsoDate } from "@/lib/rules/dates";

/** Today in the browser's time zone, as `YYYY-MM-DD`: the `p_today` the database functions expect. */
export function localToday(now: Date = new Date()): IsoDate {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
