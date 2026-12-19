import { describe, expect, it } from "vitest";
import { coverEligibility, coverPreview, coverRecipients, type RuleChore } from "./index";

const chore = (over: Partial<RuleChore> & Pick<RuleChore, "id">): RuleChore => ({
  name: over.id,
  dueDate: "2026-12-16",
  effort: 2,
  assigneeId: "maya",
  done: false,
  deleted: false,
  ...over,
});

describe("coverPreview", () => {
  it("moves the Chore's Effort from the sender's Weekly total to the recipient's", () => {
    const bins = chore({ id: "bins", effort: 3 });
    const chores = [
      bins,
      chore({ id: "plants", effort: 1 }),
      chore({ id: "cook", effort: 2, assigneeId: "dev", done: true }),
      // Another week and deleted Chores count for nothing.
      chore({ id: "later", effort: 3, assigneeId: "dev", dueDate: "2026-12-21" }),
      chore({ id: "gone", effort: 3, assigneeId: "dev", deleted: true }),
    ];
    expect(coverPreview(chores, bins, "dev")).toEqual({
      sender: { memberId: "maya", before: 4, after: 1 },
      recipient: { memberId: "dev", before: 2, after: 5 },
    });
  });

  it("refuses an Unassigned chore", () => {
    const loose = chore({ id: "loose", assigneeId: null });
    expect(() => coverPreview([loose], loose, "dev")).toThrow();
  });
});

describe("coverEligibility", () => {
  const active = ["maya", "dev", "sam"];

  it("allows the Assignee to ask another active Member for an unfinished, overdue Chore", () => {
    const old = chore({ id: "old", dueDate: "2026-12-01" });
    expect(coverEligibility({ chore: old, senderId: "maya", recipientId: "dev", activeMemberIds: active, pendingRequests: [] })).toEqual({
      eligible: true,
      reasons: [],
    });
  });

  it("lists every reason it isn't allowed", () => {
    const done = chore({ id: "done", done: true, deleted: true, assigneeId: "dev" });
    expect(
      coverEligibility({
        chore: done,
        senderId: "maya",
        recipientId: "maya",
        activeMemberIds: active,
        pendingRequests: [{ offeredChoreId: "done", requestedChoreId: null }],
      }).reasons,
    ).toEqual(["sender-not-assignee", "chore-done", "chore-deleted", "same-member", "chore-in-pending-request"]);
    expect(
      coverEligibility({
        chore: chore({ id: "x" }),
        senderId: "maya",
        recipientId: "former",
        activeMemberIds: active,
        pendingRequests: [{ offeredChoreId: "y", requestedChoreId: "x" }],
      }).reasons,
    ).toEqual(["recipient-not-active", "chore-in-pending-request"]);
  });
});

describe("coverRecipients", () => {
  it("is every other active Member, in the order given", () => {
    expect(coverRecipients(["maya", "dev", "sam"], "dev")).toEqual(["maya", "sam"]);
  });
});
