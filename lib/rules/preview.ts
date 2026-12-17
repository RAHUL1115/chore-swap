import { weeklyTotals } from "./totals";
import type { RuleChore } from "./types";

export interface PreviewSide {
  memberId: string;
  before: number;
  after: number;
}

export interface SwapPreview {
  /** The offered Chore's Assignee. */
  sender: PreviewSide;
  /** The requested Chore's Assignee. */
  recipient: PreviewSide;
}

/**
 * Both Weekly totals before and after `offered` and `requested` change
 * Assignees, for the offered Chore's week. Uneven swaps show their effect.
 */
export function swapPreview(
  chores: readonly RuleChore[],
  offered: RuleChore,
  requested: RuleChore,
): SwapPreview {
  const senderId = offered.assigneeId;
  const recipientId = requested.assigneeId;
  if (senderId === null || recipientId === null) {
    throw new Error("Both Chores in a swap must have an Assignee");
  }
  const { byMember } = weeklyTotals(
    chores,
    [
      { id: senderId, name: "" },
      { id: recipientId, name: "" },
    ],
    offered.dueDate,
  );
  const diff = requested.effort - offered.effort;
  return {
    sender: {
      memberId: senderId,
      before: byMember[senderId].total,
      after: byMember[senderId].total + diff,
    },
    recipient: {
      memberId: recipientId,
      before: byMember[recipientId].total,
      after: byMember[recipientId].total - diff,
    },
  };
}
