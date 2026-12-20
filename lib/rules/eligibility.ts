import { sameWeek } from "./dates";
import type { RuleChore } from "./types";

/**
 * A pending request of either kind: only its Chores matter here. A Cover
 * request has no requested Chore.
 */
export interface PendingSwap {
  offeredChoreId: string;
  requestedChoreId: string | null;
}

export type SwapIneligibleReason =
  | "sender-not-assignee"
  | "offered-done"
  | "requested-done"
  | "offered-deleted"
  | "requested-deleted"
  | "requested-unassigned"
  | "same-assignee"
  | "different-weeks"
  | "offered-in-pending-request"
  | "requested-in-pending-request";

export interface SwapEligibilityInput {
  /** The sender's Chore. */
  offered: RuleChore;
  /** The other Member's Chore. */
  requested: RuleChore;
  /** The Member sending the request. */
  senderId: string;
  /** The Household's pending requests (only pending ones). */
  pendingRequests: readonly PendingSwap[];
}

export interface SwapEligibility {
  eligible: boolean;
  reasons: SwapIneligibleReason[];
}

function inPendingRequest(
  choreId: string,
  pending: readonly PendingSwap[],
): boolean {
  return pending.some(
    (r) => r.offeredChoreId === choreId || r.requestedChoreId === choreId,
  );
}

/**
 * Whether `offered` may be swapped for `requested`, with every reason it may
 * not. Overdue Chores and uneven Effort are allowed.
 */
export function swapEligibility({
  offered,
  requested,
  senderId,
  pendingRequests,
}: SwapEligibilityInput): SwapEligibility {
  const reasons: SwapIneligibleReason[] = [];
  if (offered.assigneeId !== senderId) reasons.push("sender-not-assignee");
  if (offered.done) reasons.push("offered-done");
  if (requested.done) reasons.push("requested-done");
  if (offered.deleted) reasons.push("offered-deleted");
  if (requested.deleted) reasons.push("requested-deleted");
  if (requested.assigneeId === null) reasons.push("requested-unassigned");
  else if (requested.assigneeId === offered.assigneeId)
    reasons.push("same-assignee");
  if (!sameWeek(offered.dueDate, requested.dueDate))
    reasons.push("different-weeks");
  if (inPendingRequest(offered.id, pendingRequests))
    reasons.push("offered-in-pending-request");
  if (inPendingRequest(requested.id, pendingRequests))
    reasons.push("requested-in-pending-request");
  return { eligible: reasons.length === 0, reasons };
}

/** The Chores `senderId` could ask for in exchange for `offered`. */
export function eligibleRequestedChores(
  offered: RuleChore,
  chores: readonly RuleChore[],
  senderId: string,
  pendingRequests: readonly PendingSwap[],
): RuleChore[] {
  return chores.filter(
    (requested) =>
      swapEligibility({ offered, requested, senderId, pendingRequests })
        .eligible,
  );
}
