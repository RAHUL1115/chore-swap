import type { Effort } from "@/lib/rules";
import type { Json, Tables } from "@/lib/database.types";
import type {
  CancelReason,
  ChangedFields,
  RequestKind,
  RequestStatus,
  SwapRequestView,
  SwapSnapshot,
  SwapTotals,
} from "./types";

/** The swap_requests columns the screens read (Swap and Cover requests). */
export const REQUEST_COLUMNS =
  "id, kind, sender_id, recipient_id, offered_chore_id, requested_chore_id, offered_snapshot, requested_snapshot, note, status, cancel_reason, changed_fields, totals, created_at, resolved_at, resolved_by";

export type RequestRow = Pick<
  Tables<"swap_requests">,
  | "id"
  | "kind"
  | "sender_id"
  | "recipient_id"
  | "offered_chore_id"
  | "requested_chore_id"
  | "offered_snapshot"
  | "requested_snapshot"
  | "note"
  | "status"
  | "cancel_reason"
  | "changed_fields"
  | "totals"
  | "created_at"
  | "resolved_at"
  | "resolved_by"
>;

function snapshot(json: Json): SwapSnapshot {
  const s = json as { name: string; due_date: string; effort: number; assignee_id: string };
  return { name: s.name, dueDate: s.due_date, effort: s.effort as Effort, assigneeId: s.assignee_id };
}

/** A swap_requests row (snapshots and JSON as stored) in the screens' shape. */
export function requestFromRow(row: RequestRow): SwapRequestView {
  return {
    id: row.id,
    kind: row.kind as RequestKind,
    senderId: row.sender_id,
    recipientId: row.recipient_id,
    offeredChoreId: row.offered_chore_id,
    requestedChoreId: row.requested_chore_id,
    offered: snapshot(row.offered_snapshot),
    requested: row.requested_snapshot === null ? null : snapshot(row.requested_snapshot),
    note: row.note,
    status: row.status as RequestStatus,
    cancelReason: row.cancel_reason as CancelReason | null,
    changedFields: row.changed_fields as ChangedFields | null,
    totals: row.totals as SwapTotals | null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
  };
}
