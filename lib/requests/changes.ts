import { points, shortDate } from "@/lib/board";
import type { ChangedFields, ChangedSide, MemberNames, SwapRequestView } from "./types";

export interface ChangedRow {
  detail: string;
  whenRequested: string;
  now: string;
}

/** The side of the request whose Chore caused the cancellation, by reason. */
function culprit(r: SwapRequestView): string | null {
  const fields = r.changedFields ?? {};
  const has = (side: ChangedSide | undefined, keys: string[]) => side && keys.some((k) => k in side);
  const keys =
    r.cancelReason === "chore_completed"
      ? ["done"]
      : r.cancelReason === "chore_deleted"
        ? ["deleted"]
        : ["name", "due_date", "effort"];
  if (has(fields.offered, keys)) return r.offered.name;
  if (has(fields.requested, keys)) return r.requested.name;
  return null;
}

/** Why a cancelled request was cancelled, or null for any other request. */
export function cancelReasonText(r: SwapRequestView, me: string | null, names: MemberNames): string | null {
  if (r.status !== "cancelled") return null;
  const by = r.resolvedBy === me ? "you" : (r.resolvedBy && names[r.resolvedBy]) || "someone";
  if (r.cancelReason === "sender_cancelled") {
    return `${by === "you" ? "You" : by} cancelled this request.`;
  }
  const verb =
    r.cancelReason === "chore_completed" ? "completed" : r.cancelReason === "chore_deleted" ? "deleted" : "changed";
  const chore = culprit(r) ?? "One of its chores";
  return `Cancelled automatically: ${chore} was ${verb} by ${by}.`;
}

const asText = (v: unknown) => (v === null || v === undefined ? "None" : String(v));

function sideRows(name: string, side: ChangedSide | undefined, names: MemberNames): ChangedRow[] {
  if (!side) return [];
  const rows: ChangedRow[] = [];
  const field = (key: string, label: string, format: (v: unknown) => string) => {
    const change = side[key];
    if (change) rows.push({ detail: label, whenRequested: format(change.when_requested), now: format(change.now) });
  };
  if (side.deleted) rows.push({ detail: name, whenRequested: "On the board", now: "Deleted" });
  if (side.done) rows.push({ detail: name, whenRequested: "To do", now: "Completed" });
  field("name", `${name}, name`, asText);
  field("due_date", `${name}, due`, (v) => (typeof v === "string" ? shortDate(v) : asText(v)));
  field("effort", `${name}, effort`, (v) => (typeof v === "number" ? points(v) : asText(v)));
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
  return [...sideRows(r.offered.name, fields.offered, names), ...sideRows(r.requested.name, fields.requested, names)];
}
