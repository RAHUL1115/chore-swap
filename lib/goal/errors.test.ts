import { describe, expect, it } from "vitest";
import { HOUSEHOLD_ARCHIVED, PRO_REQUIRED, SAVE_FAILED } from "@/lib/errors/codes";
import { goalActionError } from "./errors";

describe("goalActionError", () => {
  it("puts target and reward problems beside their field", () => {
    expect(goalActionError({ message: "invalid_goal_target" })).toEqual({
      field: "targetPercent",
      message: "Choose a target from 1% to 100%.",
    });
    expect(goalActionError({ message: "invalid_reward" }).field).toBe("reward");
  });

  it("explains the codes the goal functions raise", () => {
    expect(goalActionError({ message: "pro_required" }).message).toBe(PRO_REQUIRED);
    expect(goalActionError({ message: "household_archived" }).message).toBe(HOUSEHOLD_ARCHIVED);
    expect(goalActionError({ message: "goal_not_found" }).message).toBe("This week's goal was already turned off.");
    expect(goalActionError({ message: "invalid_week" }).message).toBe(
      "Goals can be set for this week or next week. Reload the page and try again.",
    );
  });

  it("falls back for anything else", () => {
    expect(goalActionError({ message: "Failed to fetch" })).toEqual({ message: SAVE_FAILED });
  });
});
