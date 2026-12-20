import { weeklyTotals } from "./totals";
import type { PendingSwap } from "./eligibility";
import type { PreviewSide } from "./preview";
import type { RuleChore } from "./types";

export type CoverIneligibleReason =
  | "sender-not-assignee"
  | "chore-done"
  | "chore-deleted"
  | "same-member"
  | "recipient-not-active"
  | "chore-in-pending-request";

export interface CoverEligibilityInput {
  /** The Chore the sender wants covered. */
  chore: RuleChore;
  senderId: string;
  recipientId: string;
  /** The Household's current (not Former) Members. */
  activeMemberIds: readonly string[];
  /** The Household's pending requests of either kind. */
  pendingRequests: readonly PendingSwap[];
}

export interface CoverEligibility {
  eligible: boolean;
  reasons: CoverIneligibleReason[];
}

/**
 * Whether `senderId` may ask `recipientId` to cover `chore`, with every reason
 * they may not. Mirrors `request_cover`: only the Assignee asks, for unfinished
 * work, of another active Member, and the Chore is in no pending request of
 * either kind. Overdue Chores are allowed.
 */
export function coverEligibility({
  chore,
  senderId,
  recipientId,
  activeMemberIds,
  pendingRequests,
}: CoverEligibilityInput): CoverEligibility {
  const reasons: CoverIneligibleReason[] = [];
  if (chore.assigneeId !== senderId) reasons.push("sender-not-assignee");
  if (chore.done) reasons.push("chore-done");
  if (chore.deleted) reasons.push("chore-deleted");
  if (recipientId === senderId) reasons.push("same-member");
  else if (!activeMemberIds.includes(recipientId)) reasons.push("recipient-not-active");
  if (pendingRequests.some((r) => r.offeredChoreId === chore.id || r.requestedChoreId === chore.id)) {
    reasons.push("chore-in-pending-request");
  }
  return { eligible: reasons.length === 0, reasons };
}

/** Who `senderId` can ask for cover: every other active Member, in the order given (join order). */
export function coverRecipients(activeMemberIds: readonly string[], senderId: string): string[] {
  return activeMemberIds.filter((id) => id !== senderId);
}

export interface CoverPreview {
  /** The Chore's Assignee, who asks. */
  sender: PreviewSide;
  /** The Member asked, who would take it over. */
  recipient: PreviewSide;
}

/** Both Weekly totals before and after `recipientId` takes over `chore`, for its week. */
export function coverPreview(chores: readonly RuleChore[], chore: RuleChore, recipientId: string): CoverPreview {
  const senderId = chore.assigneeId;
  if (senderId === null) throw new Error("A Chore to cover must have an Assignee");
  const { byMember } = weeklyTotals(
    chores,
    [
      { id: senderId, name: "" },
      { id: recipientId, name: "" },
    ],
    chore.dueDate,
  );
  return {
    sender: { memberId: senderId, before: byMember[senderId].total, after: byMember[senderId].total - chore.effort },
    recipient: {
      memberId: recipientId,
      before: byMember[recipientId].total,
      after: byMember[recipientId].total + chore.effort,
    },
  };
}
