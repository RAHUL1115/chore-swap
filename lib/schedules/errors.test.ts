import { describe, expect, it } from "vitest";
import { HOUSEHOLD_ARCHIVED, PRO_REQUIRED, SAVE_FAILED } from "@/lib/errors/codes";
import { scheduleActionError } from "./errors";

describe("scheduleActionError", () => {
  it("puts field problems beside their field", () => {
    expect(scheduleActionError({ message: "invalid_start_date" })).toEqual({
      field: "startsOn",
      message: "Choose a start date from today to a year ahead.",
    });
    expect(scheduleActionError({ message: "invalid_rotation" }).field).toBe("rotation");
    expect(scheduleActionError({ message: "invalid_name" }).field).toBe("name");
  });

  it("explains the codes the Schedule and unavailable-date functions raise", () => {
    expect(scheduleActionError({ message: "invalid_dates" }).message).toBe(
      "Choose a range that ends today or later, with the end on or after the start, up to a year long.",
    );
    expect(scheduleActionError({ message: "schedule_not_found" }).message).toBe("This Schedule no longer exists.");
    expect(scheduleActionError({ message: "household_archived" }).message).toBe(HOUSEHOLD_ARCHIVED);
  });

  it("puts custom Schedule problems beside their controls and explains Household Pro", () => {
    expect(scheduleActionError({ message: "invalid_weekdays" })).toEqual({
      field: "weekdays",
      message: "Choose at least one day of the week.",
    });
    expect(scheduleActionError({ message: "invalid_interval" })).toEqual({
      field: "interval",
      message: "Choose a repeat from every week to every 52 weeks.",
    });
    expect(scheduleActionError({ message: "pro_required" })).toEqual({ message: PRO_REQUIRED });
  });

  it("explains why an occurrence can't be skipped and a Schedule can't be paused", () => {
    expect(scheduleActionError({ message: "chore_done" }).message).toBe("This chore is already done, so it stays on the board.");
    expect(scheduleActionError({ message: "chore_exchanged" }).message).toBe(
      "This chore changed hands by a swap or cover, so it stays on the board.",
    );
    expect(scheduleActionError({ message: "invalid_occurrence" }).message).toBe(
      "Only an upcoming date of this Schedule, up to a year ahead, can be skipped.",
    );
    expect(scheduleActionError({ message: "schedule_stopped" }).message).toBe("This Schedule is stopped.");
    expect(scheduleActionError({ message: "skip_not_found" }).message).toBe("This skip can no longer be undone.");
    expect(scheduleActionError({ message: "occurrence_changed" }).message).toBe(
      "This date changed on the board since you opened it. Check it and try again.",
    );
  });

  it("falls back for anything else", () => {
    expect(scheduleActionError({ message: "Failed to fetch" })).toEqual({ message: SAVE_FAILED });
  });
});
