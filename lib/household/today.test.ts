import { describe, expect, it } from "vitest";
import { boardWeeks } from "@/lib/board/weeks";
import { calendarZoneLabel, householdToday, isTimeZone, localToday, zonedToday } from "./today";

describe("localToday", () => {
  it("is the calendar date on the browser's own clock, not in UTC", () => {
    // 23:30 local time on 31 Dec, whatever the machine's zone.
    expect(localToday(new Date(2026, 11, 31, 23, 30))).toBe("2026-12-31");
    expect(localToday(new Date(2027, 0, 1, 0, 15))).toBe("2027-01-01");
  });
});

describe("zonedToday", () => {
  const instant = new Date("2026-12-20T23:30:00Z"); // Sunday 23:30 in UTC

  it("is the calendar date in the given time zone", () => {
    expect(zonedToday("UTC", instant)).toBe("2026-12-20");
    expect(zonedToday("Asia/Kolkata", instant)).toBe("2026-12-21"); // 05:00 Monday
    expect(zonedToday("America/Los_Angeles", instant)).toBe("2026-12-20"); // 15:30 Sunday
  });

  it("falls back to UTC while the Household has no time zone", () => {
    expect(zonedToday(null, instant)).toBe("2026-12-20");
  });

  it("rolls the week over at Monday 00:00 in the Household's zone", () => {
    // Sunday 23:59 then Monday 00:00 in London (UTC+0 in December).
    expect(boardWeeks(zonedToday("Europe/London", new Date("2026-12-20T23:59:00Z"))).thisWeek).toBe("2026-12-14");
    expect(boardWeeks(zonedToday("Europe/London", new Date("2026-12-21T00:00:00Z"))).thisWeek).toBe("2026-12-21");
    // Monday has already begun in Tokyo while it's still Sunday in UTC.
    expect(boardWeeks(zonedToday("Asia/Tokyo", new Date("2026-12-20T15:00:00Z"))).thisWeek).toBe("2026-12-21");
    expect(boardWeeks(zonedToday(null, new Date("2026-12-20T15:00:00Z"))).thisWeek).toBe("2026-12-14");
  });
});

describe("householdToday", () => {
  it("follows the Household's zone in a real Household", () => {
    const at = new Date("2026-12-20T20:00:00Z");
    expect(householdToday({ isDemo: false, timeZone: "Pacific/Auckland" }, at)).toBe("2026-12-21");
    expect(householdToday({ isDemo: false, timeZone: null }, at)).toBe("2026-12-20");
  });

  it("keeps the Demo calendar on the browser's own date", () => {
    const at = new Date(2026, 11, 31, 23, 30);
    expect(householdToday({ isDemo: true, timeZone: "Pacific/Auckland" }, at)).toBe("2026-12-31");
  });
});

describe("isTimeZone", () => {
  it("accepts IANA zone names and rejects anything else", () => {
    expect(isTimeZone("Europe/London")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });
});

describe("calendarZoneLabel", () => {
  it("names the zone a real Household's weeks follow, with the UTC fallback visible", () => {
    expect(calendarZoneLabel({ isDemo: false, timeZone: "Europe/Paris" })).toBe("Europe/Paris time");
    expect(calendarZoneLabel({ isDemo: false, timeZone: null })).toBe("UTC time");
  });

  it("is empty in a Demo household", () => {
    expect(calendarZoneLabel({ isDemo: true, timeZone: null })).toBeNull();
  });
});
