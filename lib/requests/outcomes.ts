import { INPUT_LIMITS } from "@/lib/rules";
import { changedFieldRows, type ChangedRow } from "./changes";
import type { ChangedFields, MemberNames, SwapRequestView, SwapTotals } from "./types";

export type AcceptOutcome =
  | { kind: "accepted"; totals: SwapTotals }
  | { kind: "refused"; message: string; rows: ChangedRow[] };

/** What `accept_swap` returned, in the screen's terms. Anything but a swap moved nothing. */
export function acceptOutcome(
  result: unknown,
  r: Pick<SwapRequestView, "offered" | "requested">,
  names: MemberNames,
): AcceptOutcome {
  const value = (result ?? {}) as { status?: string; totals?: SwapTotals; changed?: ChangedFields };
  switch (value.status) {
    case "accepted":
    case "already_accepted":
      if (value.totals) return { kind: "accepted", totals: value.totals };
      break;
    case "stale":
      return {
        kind: "refused",
        message: "This swap changed after it was sent, so it can't be accepted as sent. Nothing moved.",
        rows: changedFieldRows(value.changed ?? null, r, names),
      };
    case "cancelled":
    case "declined":
      return { kind: "refused", message: `This request was already ${value.status}, so nothing moved.`, rows: [] };
  }
  return { kind: "refused", message: "We couldn't tell whether this swap went through. Check Requests.", rows: [] };
}

const SWAP_ERRORS: Record<string, string> = {
  chore_in_pending_request: "One of these chores is already in a pending swap request. Choose a different chore.",
  chore_done: "One of these chores is already completed. Choose a different chore.",
  different_weeks: "Both chores need to be due in the same week.",
  not_assignee: "You can only offer a chore you're doing. Choose one of yours.",
  same_assignee: "Choose a chore someone else is doing.",
  chore_unassigned: "That chore is unassigned. Choose a chore someone is doing.",
  same_chore: "Choose two different chores.",
  invalid_note: `Keep the note to ${INPUT_LIMITS.swapNoteMax} characters or fewer.`,
  chore_deleted: "One of these chores has been deleted. Choose a different chore.",
  chore_not_found: "One of these chores has been deleted. Choose a different chore.",
  not_recipient: "Only the person asked can accept or decline this request.",
  not_sender: "Only the person who sent this request can cancel it.",
  request_not_found: "This request no longer exists.",
  not_allowed: "You can't make changes as this member. Reload the page and try again.",
};

/** A readable reason a swap function refused, from the database's error code (or a network failure). */
export function swapActionError(error: { message: string } | null): string {
  return (error && SWAP_ERRORS[error.message.trim()]) || "We couldn't save this. Check your connection and try again.";
}
