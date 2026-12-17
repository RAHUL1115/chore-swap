import { describe, expect, it } from "vitest";
import { choreSaveError } from "@/lib/board";

describe("why a Chore change failed", () => {
  it("puts field problems beside the field", () => {
    expect(choreSaveError({ message: "due_outside_range" })).toEqual({
      field: "dueDate",
      message: "Choose a date in this week or next week.",
    });
    expect(choreSaveError({ message: "invalid_name" }).field).toBe("name");
    expect(choreSaveError({ message: "invalid_assignee" }).field).toBe("assignee");
  });

  it("explains refusals in plain words", () => {
    expect(choreSaveError({ message: "already_assigned" })).toEqual({
      message: "Someone else assigned this chore first. The board now shows who has it.",
    });
    expect(choreSaveError({ message: "not_assignee" }).message).toBe(
      "Only the person doing this chore can mark it done or undo it.",
    );
    expect(choreSaveError({ message: "chore_deleted" }).message).toBe(
      "This chore has been deleted, so it can't be changed.",
    );
  });

  it("treats anything else, such as a lost connection, as a failed save worth retrying", () => {
    expect(choreSaveError({ message: "TypeError: Failed to fetch" })).toEqual({
      message: "We couldn't save this. Check your connection and try again.",
    });
    expect(choreSaveError(null).message).toBe("We couldn't save this. Check your connection and try again.");
  });
});
