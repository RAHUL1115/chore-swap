import { describe, expect, it } from "vitest";
import { boardWeeks, initialWeek, weekRange } from "@/lib/board";

describe("This week and Next week", () => {
  it("are the Monday–Sunday week containing today and the one after", () => {
    expect(boardWeeks("2026-12-17")).toEqual({ thisWeek: "2026-12-14", nextWeek: "2026-12-21" });
    expect(boardWeeks("2026-12-20")).toEqual({ thisWeek: "2026-12-14", nextWeek: "2026-12-21" });
  });

  it("describe their range, across months too", () => {
    expect(weekRange("2026-12-14")).toBe("14–20 December");
    expect(weekRange("2026-12-28")).toBe("28 December–3 January");
  });
});

describe("the week the board opens on", () => {
  it("is This week in a real Household", () => {
    expect(initialWeek({ isDemo: false, today: "2026-12-18", choreDates: ["2026-12-22"] })).toBe("2026-12-14");
  });

  it("is the demo week in a Demo household: this week Monday to Thursday, next week Friday to Sunday", () => {
    expect(initialWeek({ isDemo: true, today: "2026-12-17", choreDates: ["2026-12-15"] })).toBe("2026-12-14");
    expect(initialWeek({ isDemo: true, today: "2026-12-18", choreDates: ["2026-12-22"] })).toBe("2026-12-21");
  });

  it("follows the sample data when the demo was made on an earlier day of the week", () => {
    // Made on Thursday (data in this week), opened on Friday.
    expect(initialWeek({ isDemo: true, today: "2026-12-18", choreDates: ["2026-12-15", "2026-12-19"] })).toBe(
      "2026-12-14",
    );
  });
});

describe("short dates", () => {
  it("read as weekday, day and month", async () => {
    const { shortDate } = await import("@/lib/board");
    expect(shortDate("2026-12-17")).toBe("Thu 17 Dec");
    expect(shortDate("2027-01-03")).toBe("Sun 3 Jan");
  });
});
