"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { useLiveData } from "@/components/household/live-updates";
import { Avatar } from "@/components/ui/avatar";
import { FormAlert } from "@/components/ui/field";
import { Icon, type IconName } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { button } from "@/components/ui/styles";
import { choreSaveError } from "@/lib/board/errors";
import { hasErrorCode } from "@/lib/errors/codes";
import { activityEntries, groupByDay, type ActivityEntry, type ActivityRow } from "@/lib/activity/activity";

// Entries per "Load older".
const PAGE_SIZE = 50;

interface ActivityData {
  /** Every loaded entry, newest first, with no gaps: Restore is decided across all of them. */
  rows: ActivityRow[];
  /** Whether there are entries older than the oldest loaded one. */
  hasOlder: boolean;
  /** The `floor` these rows were loaded down to (null: the newest page). */
  floor: number | null;
  /** Chores deleted right now, so their deletion entries offer Restore. */
  deletedChoreIds: Set<string>;
}

const COLUMNS = "id, kind, summary, changes, snapshot, chore_id, actor_member_id, created_at";

/**
 * Loads the newest page, or once older pages have been asked for, every entry
 * from `floor` (an Activity id) up, so live updates refresh all of them.
 */
async function load(householdId: string, floor: number | null): Promise<ActivityData> {
  // Row-level security limits the reads to Households this person can see.
  const supabase = createClient();
  const newest = () =>
    supabase.from("activity").select(COLUMNS).eq("household_id", householdId).order("id", { ascending: false });
  const [activity, older, deleted] = await Promise.all([
    floor == null ? newest().limit(PAGE_SIZE + 1) : newest().gte("id", floor),
    floor == null
      ? null
      : supabase.from("activity").select("id").eq("household_id", householdId).lt("id", floor).limit(1),
    supabase.from("chores").select("id").eq("household_id", householdId).not("deleted_at", "is", null),
  ]);
  if (activity.error) throw activity.error;
  if (older?.error) throw older.error;
  if (deleted.error) throw deleted.error;
  const rows = floor == null ? activity.data.slice(0, PAGE_SIZE) : activity.data;
  return {
    rows: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      summary: r.summary,
      changes: r.changes,
      snapshot: r.snapshot,
      choreId: r.chore_id,
      actorMemberId: r.actor_member_id,
      createdAt: r.created_at,
    })),
    hasOlder: older ? older.data.length > 0 : activity.data.length > PAGE_SIZE,
    floor,
    deletedChoreIds: new Set(deleted.data.map((c) => c.id)),
  };
}

/** The id to load down to for one more page below `oldest`. */
async function olderFloor(householdId: string, oldest: number): Promise<number> {
  const { data, error } = await createClient()
    .from("activity")
    .select("id")
    .eq("household_id", householdId)
    .lt("id", oldest)
    .order("id", { ascending: false })
    .limit(PAGE_SIZE);
  if (error) throw error;
  return data.at(-1)?.id ?? oldest;
}

const BADGES: Record<string, { icon: IconName; className: string }> = {
  chore_done: { icon: "done", className: "bg-primary-tint text-primary" },
  swap_accepted: { icon: "swap", className: "bg-accent text-ink" },
  chore_undone: { icon: "undo", className: "bg-subtle text-muted" },
  chore_restored: { icon: "undo", className: "bg-subtle text-muted" },
  chore_added: { icon: "plus", className: "bg-subtle text-muted" },
  chore_edited: { icon: "pen", className: "bg-subtle text-muted" },
  chore_deleted: { icon: "trash", className: "bg-subtle text-muted" },
  chore_assigned: { icon: "user", className: "bg-subtle text-muted" },
  swap_requested: { icon: "swap", className: "bg-subtle text-muted" },
  swap_declined: { icon: "x", className: "bg-subtle text-muted" },
  swap_cancelled: { icon: "x", className: "bg-subtle text-muted" },
  cover_requested: { icon: "cover", className: "bg-subtle text-muted" },
  cover_accepted: { icon: "cover", className: "bg-accent text-ink" },
  cover_declined: { icon: "x", className: "bg-subtle text-muted" },
  cover_cancelled: { icon: "x", className: "bg-subtle text-muted" },
  demo_reset: { icon: "hist", className: "bg-subtle text-muted" },
  household_created: { icon: "household", className: "bg-subtle text-muted" },
  invite_created: { icon: "plus", className: "bg-subtle text-muted" },
  invite_cancelled: { icon: "x", className: "bg-subtle text-muted" },
  member_joined: { icon: "user", className: "bg-subtle text-muted" },
  member_rejoined: { icon: "user", className: "bg-subtle text-muted" },
  time_zone_set: { icon: "household", className: "bg-subtle text-muted" },
  goal_set: { icon: "check", className: "bg-subtle text-muted" },
  goal_stopped: { icon: "x", className: "bg-subtle text-muted" },
  goal_reached: { icon: "done", className: "bg-accent text-ink" },
  household_renamed: { icon: "pen", className: "bg-subtle text-muted" },
  vote_proposed: { icon: "inbox", className: "bg-subtle text-muted" },
  vote_passed: { icon: "check", className: "bg-primary-tint text-primary" },
  vote_rejected: { icon: "x", className: "bg-subtle text-muted" },
  vote_expired: { icon: "clock", className: "bg-subtle text-muted" },
  vote_invalidated: { icon: "x", className: "bg-subtle text-muted" },
  vote_withdrawn: { icon: "x", className: "bg-subtle text-muted" },
  time_zone_changed: { icon: "clock", className: "bg-subtle text-muted" },
  member_removed: { icon: "user", className: "bg-subtle text-muted" },
  member_left: { icon: "user", className: "bg-subtle text-muted" },
  household_archived: { icon: "household", className: "bg-subtle text-muted" },
  household_restored: { icon: "household", className: "bg-primary-tint text-primary" },
  currency_set: { icon: "wallet", className: "bg-subtle text-muted" },
  expense_added: { icon: "wallet", className: "bg-subtle text-muted" },
  expense_edited: { icon: "pen", className: "bg-subtle text-muted" },
  expense_reversed: { icon: "undo", className: "bg-subtle text-muted" },
  expense_proposed: { icon: "wallet", className: "bg-subtle text-muted" },
  expense_consent_given: { icon: "check", className: "bg-primary-tint text-primary" },
  expense_consent_declined: { icon: "x", className: "bg-subtle text-muted" },
  expense_proposal_withdrawn: { icon: "x", className: "bg-subtle text-muted" },
  repayment_recorded: { icon: "wallet", className: "bg-subtle text-muted" },
  repayment_confirmed: { icon: "check", className: "bg-primary-tint text-primary" },
  repayment_rejected: { icon: "x", className: "bg-subtle text-muted" },
  repayment_cancelled: { icon: "x", className: "bg-subtle text-muted" },
  repayment_reminded: { icon: "clock", className: "bg-subtle text-muted" },
  simplified_repayment_recorded: { icon: "wallet", className: "bg-subtle text-muted" },
  simplified_repayment_confirmed: { icon: "check", className: "bg-primary-tint text-primary" },
  simplified_repayment_rejected: { icon: "x", className: "bg-subtle text-muted" },
  simplified_repayment_cancelled: { icon: "x", className: "bg-subtle text-muted" },
  dispute_opened: { icon: "alert", className: "bg-subtle text-muted" },
  dispute_responded: { icon: "inbox", className: "bg-subtle text-muted" },
  dispute_resolved: { icon: "check", className: "bg-primary-tint text-primary" },
  dispute_withdrawn: { icon: "x", className: "bg-subtle text-muted" },
  schedule_created: { icon: "repeat", className: "bg-subtle text-muted" },
  schedule_stopped: { icon: "x", className: "bg-subtle text-muted" },
  chore_scheduled: { icon: "repeat", className: "bg-subtle text-muted" },
  occurrence_skipped: { icon: "x", className: "bg-subtle text-muted" },
  occurrence_unskipped: { icon: "undo", className: "bg-subtle text-muted" },
  schedule_paused: { icon: "clock", className: "bg-subtle text-muted" },
  schedule_resumed: { icon: "repeat", className: "bg-subtle text-muted" },
  unavailability_added: { icon: "clock", className: "bg-subtle text-muted" },
  unavailability_removed: { icon: "clock", className: "bg-subtle text-muted" },
  pro_purchase_confirmed: { icon: "wallet", className: "bg-subtle text-muted" },
  pro_purchase_cancelled: { icon: "x", className: "bg-subtle text-muted" },
  pro_checkout_started: { icon: "wallet", className: "bg-subtle text-muted" },
  pro_purchase_finalized: { icon: "check", className: "bg-primary-tint text-primary" },
  pro_purchase_failed: { icon: "x", className: "bg-subtle text-muted" },
  pro_purchase_review: { icon: "wallet", className: "bg-warn-tint text-warn" },
  demo_checkout_started: { icon: "wallet", className: "bg-subtle text-muted" },
  demo_checkout_succeeded: { icon: "check", className: "bg-primary-tint text-primary" },
  demo_checkout_cancelled: { icon: "x", className: "bg-subtle text-muted" },
  demo_checkout_failed: { icon: "x", className: "bg-subtle text-muted" },
};

/** The Activity log: every change in the Household, newest first, grouped by day. */
export function ActivityLog() {
  const { household, members, member, dataVersion } = useActingMember();
  const [floor, setFloor] = useState<number | null>(null);
  const [olderFailed, setOlderFailed] = useState(false);
  const { status, data, refetch } = useLiveData(
    useCallback(() => load(household.id, floor), [household.id, floor]),
    dataVersion,
  );
  // Waiting for the re-fetch that includes the page asked for.
  const loadingOlder = data != null && data.floor !== floor && status !== "error";
  const days = useMemo(
    () => (data ? groupByDay(activityEntries(data.rows, members, data.deletedChoreIds)) : []),
    [data, members],
  );
  const [restoring, setRestoring] = useState<string | null>(null);
  const { show: showToast, dismiss: dismissToast } = useToast();

  async function loadOlder() {
    const oldest = data?.rows.at(-1)?.id;
    if (oldest == null) return;
    setOlderFailed(false);
    try {
      setFloor(await olderFloor(household.id, oldest));
    } catch {
      setOlderFailed(true);
    }
  }

  async function restore(choreId: string, choreName: string) {
    if (!member) return;
    setRestoring(choreId);
    dismissToast();
    const { error } = await createClient().rpc("restore_chore", { p_actor: member.id, p_chore: choreId });
    await refetch();
    setRestoring(null);
    if (error) {
      const text =
        hasErrorCode(error, "not_allowed", "invalid_today")
          ? choreSaveError(error).message
          : `We couldn't restore ${choreName}. Check your connection and try again.`;
      showToast({ tone: "error", text, action: { label: "Try again", onClick: () => void restore(choreId, choreName) } });
      return;
    }
    showToast({ text: `${choreName} is back on the board.` });
  }

  return (
    <main id="main" className="mx-auto w-full max-w-[864px] flex-1 px-4 pt-[18px] pb-28 md:px-8 md:pt-8 md:pb-12">
      <h1 className="text-2xl font-bold md:text-3xl">Activity</h1>
      <p className="text-muted">What&apos;s happened around the house.</p>

      {status === "error" && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <FormAlert>
            {data
              ? "We couldn't refresh the Activity log, so it may be out of date."
              : "We couldn't load the Activity log. Check your connection and try again."}
          </FormAlert>
          <button type="button" className={button.secondary} onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}

      {status === "loading" && (
        <p role="status" className="py-12 text-center text-muted">
          Loading the Activity log…
        </p>
      )}

      {data && data.rows.length === 0 && (
        <div className="mt-6 flex flex-col items-center gap-3 rounded-lg bg-surface px-6 py-10 text-center shadow-card">
          <h2 className="text-xl font-bold">Your household activity will appear here.</h2>
          <Link href={`/h/${household.id}`} className={`${button.primary} mt-2`}>
            Go to the board
          </Link>
        </div>
      )}

      {days.map((day) => (
        <section key={day.heading} className="mt-6" aria-labelledby={`day-${day.entries[0].id}`}>
          <h2 id={`day-${day.entries[0].id}`} className="mb-2 text-md font-bold">
            {day.heading}
          </h2>
          <ol className="rounded-lg bg-surface px-5 py-1 shadow-card">
            {day.entries.map((entry) => (
              <Entry
                key={entry.id}
                entry={entry}
                restoring={entry.restore != null && restoring === entry.restore.choreId}
                onRestore={member ? restore : undefined}
              />
            ))}
          </ol>
        </section>
      ))}

      {data?.hasOlder && (
        <div className="mt-6 flex flex-col items-center gap-3">
          {olderFailed && <FormAlert>We couldn&apos;t load older entries. Check your connection and try again.</FormAlert>}
          <button type="button" className={button.secondary} disabled={loadingOlder} onClick={() => void loadOlder()}>
            {loadingOlder ? "Loading older…" : "Load older"}
          </button>
        </div>
      )}
    </main>
  );
}

function Entry({
  entry,
  restoring,
  onRestore,
}: {
  entry: ActivityEntry;
  restoring: boolean;
  onRestore?: (choreId: string, choreName: string) => void;
}) {
  const badge = BADGES[entry.kind] ?? { icon: "hist", className: "bg-subtle text-muted" };
  return (
    <li className="flex items-start gap-3 border-line py-3 not-first:border-t">
      {entry.who ? (
        <Avatar name={entry.who.name} colour={entry.who.colour} />
      ) : (
        <span aria-hidden="true" className="inline-flex size-8 flex-none items-center justify-center rounded-full bg-subtle text-muted">
          <Icon name="hist" small />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="break-words">
          {entry.lead && <strong>{entry.lead} </strong>}
          {entry.text}
        </p>
        {entry.changes && (
          <ul className="mt-1 text-sm">
            {entry.changes.map((c) => (
              <li key={c.label}>
                <span className="text-muted">{c.label}:</span> {c.from} <span aria-label="changed to">→</span> {c.to}
              </li>
            ))}
          </ul>
        )}
        {entry.deleted && (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 rounded-sm bg-subtle px-3 py-2 text-sm">
            {entry.deleted.map((d) => (
              <div key={d.label} className="contents">
                <dt className="text-muted">{d.label}</dt>
                <dd className="break-words">{d.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="text-sm text-muted tabular-nums">
          <time dateTime={entry.day}>{entry.time}</time>
        </p>
        {entry.restore && onRestore && (
          <button
            type="button"
            className={`${button.secondary} mt-2`}
            disabled={restoring}
            aria-label={`Restore ${entry.restore.choreName}`}
            onClick={() => onRestore(entry.restore!.choreId, entry.restore!.choreName)}
          >
            <Icon name="undo" small />
            {restoring ? "Restoring…" : "Restore"}
          </button>
        )}
      </div>
      <span aria-hidden="true" className={`inline-flex size-8 flex-none items-center justify-center rounded-full ${badge.className}`}>
        <Icon name={badge.icon} small />
      </span>
    </li>
  );
}
