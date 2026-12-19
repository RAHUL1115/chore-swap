import type { Effort, IsoDate } from "@/lib/rules";

/** A Chore as it was when the request was sent (the request's terms). */
export interface SwapSnapshot {
  name: string;
  dueDate: IsoDate;
  effort: Effort;
  assigneeId: string;
}

/** swap: two Chores change Assignees. cover: the recipient takes over the offered Chore. */
export type RequestKind = "swap" | "cover";
export type RequestStatus = "pending" | "accepted" | "declined" | "cancelled";
export type CancelReason =
  | "chore_edited"
  | "chore_completed"
  | "chore_deleted"
  | "sender_cancelled"
  /** The sender or recipient left or was removed. */
  | "member_left"
  /** The Household was archived. */
  | "household_archived";

/** One side's differences: `{field: {when_requested, now}}` as the database stores them. */
export type ChangedSide = Record<string, { when_requested: unknown; now: unknown }>;
export interface ChangedFields {
  offered?: ChangedSide;
  requested?: ChangedSide;
}

export interface SwapTotals {
  sender: { before: number; after: number };
  recipient: { before: number; after: number };
}

/** A Swap or Cover request as the screens read it. A Cover request has no requested side. */
export interface SwapRequestView {
  id: string;
  kind: RequestKind;
  senderId: string;
  recipientId: string;
  /** The sender's Chore (the one to cover, for a Cover request). */
  offeredChoreId: string;
  requestedChoreId: string | null;
  offered: SwapSnapshot;
  requested: SwapSnapshot | null;
  note: string | null;
  status: RequestStatus;
  cancelReason: CancelReason | null;
  changedFields: ChangedFields | null;
  totals: SwapTotals | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

/** Display names by Member id. */
export type MemberNames = Readonly<Record<string, string>>;
