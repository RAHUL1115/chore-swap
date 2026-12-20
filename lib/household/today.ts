import type { IsoDate } from "@/lib/rules/dates";

/** The zone a Household's calendar follows until its Members choose one. */
export const FALLBACK_TIME_ZONE = "UTC";

/** Today in the browser's time zone, as `YYYY-MM-DD`. The Demo calendar's "today". */
export function localToday(now: Date = new Date()): IsoDate {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Today in `timeZone` (an IANA name), or in UTC when it's null, as `YYYY-MM-DD`. */
export function zonedToday(timeZone: string | null, now: Date = new Date()): IsoDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone ?? FALLBACK_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * The Household's "today", the `p_today` its database functions expect. A
 * real Household's weeks follow its shared time zone (UTC until one is
 * chosen), the way the database derives them; a Demo household keeps the
 * browser's own date so its sample week stays the same for everyone.
 */
export function householdToday(
  household: { isDemo: boolean; timeZone: string | null },
  now: Date = new Date(),
): IsoDate {
  return household.isDemo ? localToday(now) : zonedToday(household.timeZone, now);
}

/** True for a time zone name this browser knows (e.g. `Europe/London`). */
export function isTimeZone(name: string): boolean {
  if (!name) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** The browser's own time zone: a new Household starts with its creator's. */
let zoneList: readonly string[] | undefined;

/** Every zone the browser knows, for pickers (the same list on every call; just UTC if it can't list them). */
export function timeZoneList(): readonly string[] {
  if (!zoneList) {
    try {
      zoneList = Intl.supportedValuesOf("timeZone");
    } catch {
      zoneList = [FALLBACK_TIME_ZONE];
    }
  }
  return zoneList;
}

export function browserTimeZone(): string | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && isTimeZone(zone) ? zone : null;
}

/** "Europe/Paris time": the zone a real Household's weeks follow ("UTC time" until one is chosen). Null in a Demo. */
export function calendarZoneLabel(household: { isDemo: boolean; timeZone: string | null }): string | null {
  return household.isDemo ? null : `${household.timeZone ?? FALLBACK_TIME_ZONE} time`;
}
