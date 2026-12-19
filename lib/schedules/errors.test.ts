import { describe, expect, it } from "vitest";
import { HOUSEHOLD_ARCHIVED, SAVE_FAILED } from "@/lib/errors/codes";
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

  it("falls back for anything else", () => {
    expect(scheduleActionError({ message: "Failed to fetch" })).toEqual({ message: SAVE_FAILED });
  });
});
