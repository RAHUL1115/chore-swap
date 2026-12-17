import { describe, expect, it } from "vitest";
import { localToday } from "./today";

describe("localToday", () => {
  it("is the calendar date on the browser's own clock, not in UTC", () => {
    // 23:30 local time on 31 Dec, whatever the machine's zone.
    expect(localToday(new Date(2026, 11, 31, 23, 30))).toBe("2026-12-31");
    expect(localToday(new Date(2027, 0, 1, 0, 15))).toBe("2027-01-01");
  });
});
