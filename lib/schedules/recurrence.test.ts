import { describe, expect, it } from "vitest";
import { currentGroup, describeRecurrence, isCustomSchedule, skipWindow } from "./recurrence";

// 2026-12-23 is a Wednesday (ISO weekday 3).
const wednesday = "2026-12-23";

describe("isCustomSchedule", () => {
  it("is free for a weekly Schedule on its start date's weekday with everyone taking turns", () => {
    expect(isCustomSchedule({ startsOn: wednesday, weekdays: [3], intervalWeeks: 1, members: null })).toBe(false);
  });

  it("needs Household Pro for other weekdays, several weekdays, a longer interval or a Rotation group", () => {
    expect(isCustomSchedule({ startsOn: wednesday, weekdays: [1], intervalWeeks: 1, members: null })).toBe(true);
    expect(isCustomSchedule({ startsOn: wednesday, weekdays: [3, 5], intervalWeeks: 1, members: null })).toBe(true);
    expect(isCustomSchedule({ startsOn: wednesday, weekdays: [3], intervalWeeks: 2, members: null })).toBe(true);
    expect(isCustomSchedule({ startsOn: wednesday, weekdays: [3], intervalWeeks: 1, members: ["ada"] })).toBe(true);
  });
});

describe("describeRecurrence", () => {
  it("names the weekdays in calendar order and the interval", () => {
    expect(describeRecurrence([3], 1)).toBe("Every Wednesday");
    expect(describeRecurrence([1, 4], 1)).toBe("Every Mon and Thu");
    expect(describeRecurrence([1, 3, 5], 2)).toBe("Every 2 weeks on Mon, Wed and Fri");
    expect(describeRecurrence([7], 3)).toBe("Every 3 weeks on Sunday");
    expect(describeRecurrence([1, 2, 3, 4, 5, 6, 7], 1)).toBe("Every day");
  });
});

describe("a Rotation group being drafted", () => {
  it("drops someone who left while the form was open, keeping the order", () => {
    expect(currentGroup(["c", "a", "b"], [{ id: "a" }, { id: "c" }])).toEqual(["c", "a"]);
  });
});

describe("when an occurrence can be skipped", () => {
  const today = "2026-12-20";
  it("from today up to a year ahead, as the database allows", () => {
    expect(skipWindow("2026-12-20", today)).toEqual({ canSkip: true });
    expect(skipWindow("2027-12-20", today)).toEqual({ canSkip: true });
  });

  it("not in the past, and later dates say from when", () => {
    expect(skipWindow("2026-12-19", today)).toEqual({ canSkip: false, opensOn: null });
    expect(skipWindow("2027-12-27", today)).toEqual({ canSkip: false, opensOn: "2026-12-27" });
  });
});
