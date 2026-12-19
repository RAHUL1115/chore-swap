import { describe, expect, it } from "vitest";
import { nextOccurrences, occurrenceDates, rotationTurns, type RotationSlot } from "./rotation";

const ada: RotationSlot = { memberId: "ada", position: 1 };
const ben: RotationSlot = { memberId: "ben", position: 2 };
const cy: RotationSlot = { memberId: "cy", position: 3 };

describe("occurrenceDates", () => {
  it("lists the start date's weekday in the window, from the start date on", () => {
    // 2026-12-21 is a Monday; a Schedule starting Wednesday 23 Dec.
    expect(occurrenceDates("2026-12-23", "2026-12-21", "2027-01-03")).toEqual(["2026-12-23", "2026-12-30"]);
  });

  it("is empty before the start date", () => {
    expect(occurrenceDates("2027-02-03", "2026-12-21", "2027-01-03")).toEqual([]);
  });

  it("skips dates before the start date inside the window", () => {
    expect(occurrenceDates("2026-12-30", "2026-12-21", "2027-01-03")).toEqual(["2026-12-30"]);
  });
});

describe("nextOccurrences", () => {
  it("lists the next dates strictly after a day, never before the start date", () => {
    expect(nextOccurrences("2026-12-23", "2027-01-03", 3)).toEqual(["2027-01-06", "2027-01-13", "2027-01-20"]);
    expect(nextOccurrences("2027-02-03", "2027-01-03", 2)).toEqual(["2027-02-03", "2027-02-10"]);
    expect(nextOccurrences("2026-12-23", "2026-12-23", 1)).toEqual(["2026-12-30"]);
  });
});

describe("rotationTurns", () => {
  const dates = ["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"];

  it("takes turns round-robin in rotation order", () => {
    expect(rotationTurns({ slots: [ada, ben, cy], nextPosition: 1, dates, unavailable: [] })).toEqual([
      { date: "2026-12-21", memberId: "ada" },
      { date: "2026-12-28", memberId: "ben" },
      { date: "2027-01-04", memberId: "cy" },
      { date: "2027-01-11", memberId: "ada" },
    ]);
  });

  it("starts at the first slot at or after the next position, wrapping round", () => {
    const turns = rotationTurns({ slots: [ada, ben], nextPosition: 2, dates: dates.slice(0, 2), unavailable: [] });
    expect(turns.map((t) => t.memberId)).toEqual(["ben", "ada"]);
    // A next position past the end (the last Member left) wraps to the first.
    const wrapped = rotationTurns({ slots: [ada, ben], nextPosition: 9, dates: dates.slice(0, 1), unavailable: [] });
    expect(wrapped.map((t) => t.memberId)).toEqual(["ada"]);
  });

  it("skips a Member unavailable on the date (inclusive) and continues after the selected Member", () => {
    const turns = rotationTurns({
      slots: [ada, ben, cy],
      nextPosition: 1,
      dates: dates.slice(0, 3),
      unavailable: [{ memberId: "ada", startsOn: "2026-12-15", endsOn: "2026-12-21" }],
    });
    // Ada is away on the 21st (her last day away): Ben takes it, then Cy, then Ada.
    expect(turns.map((t) => t.memberId)).toEqual(["ben", "cy", "ada"]);
  });

  it("leaves the Chore Unassigned when nobody is available, without moving the turn", () => {
    const turns = rotationTurns({
      slots: [ada, ben],
      nextPosition: 2,
      dates: dates.slice(0, 2),
      unavailable: [
        { memberId: "ada", startsOn: "2026-12-21", endsOn: "2026-12-21" },
        { memberId: "ben", startsOn: "2026-12-20", endsOn: "2026-12-22" },
      ],
    });
    expect(turns).toEqual([
      { date: "2026-12-21", memberId: null },
      { date: "2026-12-28", memberId: "ben" },
    ]);
  });

  it("is Unassigned for an empty rotation", () => {
    expect(rotationTurns({ slots: [], nextPosition: 1, dates: dates.slice(0, 1), unavailable: [] })).toEqual([
      { date: "2026-12-21", memberId: null },
    ]);
  });

  it("orders slots by position whatever order they are given in", () => {
    const turns = rotationTurns({ slots: [cy, ada, ben], nextPosition: 1, dates: dates.slice(0, 3), unavailable: [] });
    expect(turns.map((t) => t.memberId)).toEqual(["ada", "ben", "cy"]);
  });
});
