import { localToday } from "@/lib/household/today";
import { showDueDate, showEffort, showText } from "@/lib/board";
import { addDays, type IsoDate } from "@/lib/rules";

export type ActivityKind =
  | "chore_added"
  | "chore_edited"
  | "chore_deleted"
  | "chore_restored"
  | "chore_assigned"
  | "chore_done"
  | "chore_undone"
  | "swap_requested"
  | "swap_accepted"
  | "swap_declined"
  | "swap_cancelled"
  | "cover_requested"
  | "cover_accepted"
  | "cover_declined"
  | "cover_cancelled"
  | "demo_reset"
  | "household_created"
  | "invite_created"
  | "invite_cancelled"
  | "member_joined"
  | "member_rejoined"
  | "time_zone_set"
  | "household_renamed"
  | "vote_proposed"
  | "vote_passed"
  | "vote_rejected"
  | "vote_expired"
  | "vote_invalidated"
  | "vote_withdrawn"
  | "time_zone_changed"
  | "member_removed"
  | "member_left"
  | "household_archived"
  | "household_restored"
  | "currency_set"
  | "expense_added"
  | "expense_edited"
  | "expense_reversed"
  | "expense_proposed"
  | "expense_consent_given"
  | "expense_consent_declined"
  | "expense_proposal_withdrawn"
  | "repayment_recorded"
  | "repayment_confirmed"
  | "repayment_rejected"
  | "repayment_cancelled"
  | "repayment_reminded"
  | "simplified_repayment_recorded"
  | "simplified_repayment_confirmed"
  | "simplified_repayment_rejected"
  | "simplified_repayment_cancelled"
  | "dispute_opened"
  | "dispute_responded"
  | "dispute_resolved"
  | "dispute_withdrawn"
  | "schedule_created"
  | "schedule_stopped"
  | "chore_scheduled"
  | "occurrence_skipped"
  | "occurrence_unskipped"
  | "schedule_paused"
  | "schedule_resumed"
  | "unavailability_added"
  | "unavailability_removed"
  | "goal_set"
  | "goal_stopped"
  | "goal_reached"
  | "pro_purchase_confirmed"
  | "pro_purchase_cancelled"
  | "pro_checkout_started"
  | "pro_purchase_finalized"
  | "pro_purchase_failed"
  | "pro_purchase_review"
  | "demo_checkout_started"
  | "demo_checkout_succeeded"
  | "demo_checkout_cancelled"
  | "demo_checkout_failed";

/** One Activity log row as read from the database. */
export interface ActivityRow {
  id: number;
  kind: ActivityKind | string;
  /** Readable text written by the database, starting with the acting Member's name. */
  summary: string;
  /** `{field: {old, new}}`. */
  changes: unknown;
  /** The full Chore row, for deletions. */
  snapshot: unknown;
  /** The Chore the entry is about, if any. */
  choreId: string | null;
  /** Empty for a demo reset. */
  actorMemberId: string | null;
  createdAt: string;
}

export interface ActivityMember {
  id: string;
  displayName: string;
  colour: string;
}

export interface ActivityEntry {
  id: number;
  kind: string;
  /** The acting Member, or null for a demo reset. */
  who: { name: string; colour: string } | null;
  /** Shown in bold before `text`; null when the text stands on its own. */
  lead: string | null;
  text: string;
  /** The entry's local time, e.g. "9:40 AM". */
  time: string;
  /** Local date of the entry, for grouping. */
  day: IsoDate;
  /** Edits: each changed field, old → new. */
  changes?: { label: string; from: string; to: string }[];
  /** Deletions: the deleted Chore's full details. */
  deleted?: { label: string; value: string }[];
  /** Set on a still-deleted Chore's latest deletion: the Chore that Restore brings back. */
  restore?: { choreId: string; choreName: string };
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });

// Edit fields in the order the database lists them in the summary.
const EDIT_FIELDS: { key: string; label: string; summaryLabel: string; show: (v: unknown) => string }[] = [
  { key: "name", label: "Name", summaryLabel: "name", show: showText },
  { key: "due_date", label: "Due date", summaryLabel: "due date", show: showDueDate },
  { key: "effort", label: "Effort", summaryLabel: "effort", show: showEffort },
  { key: "room", label: "Room", summaryLabel: "room", show: showText },
  { key: "notes", label: "Notes", summaryLabel: "notes", show: showText },
];

function editChanges(changes: unknown) {
  if (!isObject(changes)) return [];
  return EDIT_FIELDS.flatMap((f) => {
    const change = changes[f.key];
    if (!isObject(change)) return [];
    return [{ label: f.label, from: f.show(change.old), to: f.show(change.new), summaryLabel: f.summaryLabel }];
  });
}

/** Turns one log row into what the Activity log shows. */
export function activityEntry(row: ActivityRow, members: readonly ActivityMember[]): ActivityEntry {
  const actor = members.find((m) => m.id === row.actorMemberId) ?? null;
  const created = new Date(row.createdAt);

  let lead: string | null = null;
  let text = row.summary;
  if (actor && row.summary.startsWith(`${actor.displayName} `)) {
    lead = actor.displayName;
    text = row.summary.slice(actor.displayName.length + 1);
  }

  const entry: ActivityEntry = {
    id: row.id,
    kind: row.kind,
    who: actor ? { name: actor.displayName, colour: actor.colour } : null,
    lead,
    text,
    time: timeFormat.format(created),
    day: localToday(created),
  };

  if (row.kind === "chore_edited") {
    const changes = editChanges(row.changes);
    if (changes.length > 0) {
      // The summary repeats every change inline; the list shows them instead.
      const cut = text.indexOf(`: ${changes[0].summaryLabel} `);
      if (cut > 0) entry.text = text.slice(0, cut);
      entry.changes = changes.map(({ label, from, to }) => ({ label, from, to }));
    }
  }

  if (row.kind === "chore_deleted" && isObject(row.snapshot)) {
    const s = row.snapshot;
    const assignee = s.assignee_id == null ? null : members.find((m) => m.id === s.assignee_id);
    entry.deleted = [
      { label: "Name", value: showText(s.name) },
      { label: "Due date", value: showDueDate(s.due_date) },
      { label: "Effort", value: showEffort(s.effort) },
      { label: "Assignee", value: s.assignee_id == null ? "Unassigned" : (assignee?.displayName ?? "A former Member") },
      { label: "Status", value: s.done ? "Done" : "To do" },
      { label: "Room", value: showText(s.room) },
      { label: "Notes", value: showText(s.notes) },
    ];
  }

  return entry;
}

/**
 * Turns log rows (newest first) into entries, offering Restore on the latest
 * deletion of each Chore in `deletedChoreIds` (those still deleted now). A
 * skip that took a Chore off the board counts as its deletion.
 */
export function activityEntries(
  rows: readonly ActivityRow[],
  members: readonly ActivityMember[],
  deletedChoreIds: ReadonlySet<string>,
): ActivityEntry[] {
  const offered = new Set<string>();
  return rows.map((row) => {
    const entry = activityEntry(row, members);
    if ((row.kind === "chore_deleted" || row.kind === "occurrence_skipped") && row.choreId && deletedChoreIds.has(row.choreId) && !offered.has(row.choreId)) {
      offered.add(row.choreId);
      const name = isObject(row.snapshot) ? String(row.snapshot.name) : "This chore";
      entry.restore = { choreId: row.choreId, choreName: name };
    }
    return entry;
  });
}

export interface ActivityDay {
  heading: string;
  entries: ActivityEntry[];
}

/** Groups entries (already newest first) by local day: "Today", "Yesterday", "Monday 14 December". */
export function groupByDay(entries: readonly ActivityEntry[], now: Date = new Date()): ActivityDay[] {
  const today = localToday(now);
  const yesterday = addDays(today, -1);
  const headingFor = (day: IsoDate) =>
    day === today
      ? "Today"
      : day === yesterday
        ? "Yesterday"
        : dayFormat.format(new Date(`${day}T12:00:00`)).replace(",", "");
  const groups: (ActivityDay & { day: IsoDate })[] = [];
  for (const entry of entries) {
    const last = groups.at(-1);
    if (last?.day === entry.day) last.entries.push(entry);
    else groups.push({ day: entry.day, heading: headingFor(entry.day), entries: [entry] });
  }
  return groups.map(({ heading, entries }) => ({ heading, entries }));
}
