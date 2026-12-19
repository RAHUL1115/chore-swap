import { describe, expect, it } from "vitest";
import { choreSaveError } from "@/lib/board/errors";
import { householdActionError } from "@/lib/household/errors";
import { voteActionError } from "@/lib/household/votes";
import { expenseActionError } from "@/lib/money";
import { coverActionError, swapActionError } from "@/lib/requests";
import { HOUSEHOLD_ARCHIVED } from "./codes";

describe("an archived Household", () => {
  it("explains household_archived the same way wherever a write is refused", () => {
    const archived = { message: "household_archived" };
    expect(HOUSEHOLD_ARCHIVED).toBe("This Household is archived, so nothing can change until it's restored.");
    expect(choreSaveError(archived)).toEqual({ message: HOUSEHOLD_ARCHIVED });
    expect(householdActionError(archived)).toBe(HOUSEHOLD_ARCHIVED);
    expect(voteActionError(archived)).toBe(HOUSEHOLD_ARCHIVED);
    expect(swapActionError(archived)).toBe(HOUSEHOLD_ARCHIVED);
    expect(coverActionError(archived)).toBe(HOUSEHOLD_ARCHIVED);
    expect(expenseActionError(archived)).toBe(HOUSEHOLD_ARCHIVED);
  });

  it("explains the archive and restore vote codes", () => {
    expect(voteActionError({ message: "already_archived" })).toBe("The Household is already archived.");
    expect(voteActionError({ message: "not_archived" })).toBe("The Household isn't archived.");
  });
});
