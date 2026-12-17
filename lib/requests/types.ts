import type { Effort, IsoDate } from "@/lib/rules";

/** A Chore as it was when the request was sent (the request's terms). */
export interface SwapSnapshot {
  name: string;
  dueDate: IsoDate;
  effort: Effort;
  assigneeId: string;
}

export type RequestStatus = "pending" | "accepted" | "declined" | "cancelled";
export type CancelReason = "chore_edited" | "chore_completed" | "chore_deleted" | "sender_cancelled";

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

/** A Swap request as the screens read it. */
export interface SwapRequestView {
  id: string;
  senderId: string;
  recipientId: string;
  offeredChoreId: string;
  requestedChoreId: string;
  offered: SwapSnapshot;
  requested: SwapSnapshot;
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
