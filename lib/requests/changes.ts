import { showDueDate, showEffort, showText } from "@/lib/board";
import type { CancelReason, ChangedFields, ChangedSide, MemberNames, SwapRequestView } from "./types";

export interface ChangedRow {
  detail: string;
  whenRequested: string;
  now: string;
}

/** Automatic cancellations: what happened to the Chore, and which recorded changes show it. */
const CANCEL_REASONS: Record<
  Exclude<CancelReason, "sender_cancelled" | "member_left" | "household_archived">,
  { verb: string; keys: string[] }
> = {
  chore_completed: { verb: "completed", keys: ["done"] },
  chore_deleted: { verb: "deleted", keys: ["deleted"] },
  chore_edited: { verb: "changed", keys: ["name", "due_date", "effort"] },
};

const automaticReason = (r: SwapRequestView) =>
  CANCEL_REASONS[r.cancelReason === "chore_completed" || r.cancelReason === "chore_deleted" ? r.cancelReason : "chore_edited"];

/** The side of the request whose Chore caused the cancellation, by reason. */
function culprit(r: SwapRequestView): string | null {
  const fields = r.changedFields ?? {};
  const has = (side: ChangedSide | undefined, keys: string[]) => side && keys.some((k) => k in side);
  const { keys } = automaticReason(r);
  if (has(fields.offered, keys)) return r.offered.name;
  if (r.requested && has(fields.requested, keys)) return r.requested.name;
  return null;
}

/** Why a cancelled request was cancelled, or null for any other request. */
export function cancelReasonText(r: SwapRequestView, me: string | null, names: MemberNames): string | null {
  if (r.status !== "cancelled") return null;
  const by = r.resolvedBy === me ? "you" : (r.resolvedBy && names[r.resolvedBy]) || "someone";
  if (r.cancelReason === "sender_cancelled") {
    return `${by === "you" ? "You" : by} cancelled this request.`;
  }
  if (r.cancelReason === "member_left") {
    return by === "you"
      ? "Cancelled automatically: you left the Household."
      : `Cancelled automatically: ${by === "someone" ? "a Member" : by} is no longer a Member.`;
  }
  if (r.cancelReason === "household_archived") return "Cancelled automatically: the Household was archived.";
  const { verb } = automaticReason(r);
  const chore = culprit(r) ?? "One of its chores";
  return `Cancelled automatically: ${chore} was ${verb} by ${by}.`;
}

function sideRows(name: string, side: ChangedSide | undefined, names: MemberNames): ChangedRow[] {
  if (!side) return [];
  const rows: ChangedRow[] = [];
  const field = (key: string, label: string, format: (v: unknown) => string) => {
    const change = side[key];
    if (change) rows.push({ detail: label, whenRequested: format(change.when_requested), now: format(change.now) });
  };
  if (side.deleted) rows.push({ detail: name, whenRequested: "On the board", now: "Deleted" });
  if (side.done) rows.push({ detail: name, whenRequested: "To do", now: "Completed" });
  field("name", `${name}, name`, showText);
  field("due_date", `${name}, due`, showDueDate);
  field("effort", `${name}, effort`, showEffort);
  field("assignee_id", `${name}, assignee`, (v) => (typeof v === "string" ? (names[v] ?? "Someone") : "Unassigned"));
  return rows;
}

/** The "Detail / When requested / Now" rows for a request's recorded changes (offered Chore first). */
export function changedRows(r: SwapRequestView, names: MemberNames): ChangedRow[] {
  return changedFieldRows(r.changedFields, r, names);
}

/** The same rows for any `{offered, requested}` differences, e.g. a stale Accept's `changed`. */
export function changedFieldRows(
  fields: ChangedFields | null,
  r: Pick<SwapRequestView, "offered" | "requested">,
  names: MemberNames,
): ChangedRow[] {
  if (!fields) return [];
  return [
    ...sideRows(r.offered.name, fields.offered, names),
    ...(r.requested ? sideRows(r.requested.name, fields.requested, names) : []),
  ];
}
