import type { SupabaseClient } from "@supabase/supabase-js";
import type { Effort, IsoDate, RotationSlot, Unavailability } from "@/lib/rules";

export interface ScheduleView {
  id: string;
  name: string;
  room: string | null;
  notes: string | null;
  effort: Effort;
  /** The earliest date; the first occurrence is the first chosen weekday on or after it. */
  startsOn: IsoDate;
  /** ISO weekdays (1 = Monday), ascending. */
  weekdays: number[];
  /** Repeats every this many weeks, from the Monday of the start date's week. */
  intervalWeeks: number;
  /** Made with everyone: Members who join later take turns too. */
  isGeneral: boolean;
  /** The Rotation position whose turn is next. */
  nextPosition: number;
  /** The Rotation's current Members, in turn order. */
  slots: RotationSlot[];
  stoppedAt: string | null;
  /** Paused (Household Pro): nothing is generated and the next turn waits. */
  pausedAt: string | null;
}

export interface UnavailabilityView extends Unavailability {
  id: string;
}

/** One upcoming occurrence and whose turn it would be (null: Unassigned, nobody available). */
export interface Turn {
  date: IsoDate;
  memberId: string | null;
  /** Skipped: it takes this turn but creates no Chore. */
  skipped?: boolean;
}

/** A Schedule's Chore on the board, due today or later. */
export interface BoardOccurrence {
  choreId: string;
  /** The occurrence's original date (what skipping names). */
  occurrenceOn: IsoDate;
  dueDate: IsoDate;
  assigneeId: string | null;
  done: boolean;
}

/** A skip for today or later: of a Chore taken off the board (choreId), or a date still to come. */
export interface SkipView {
  occurrenceOn: IsoDate;
  choreId: string | null;
  /** Can still be undone: it took a Chore off the board, or its date hasn't been reached. */
  undoable: boolean;
}

export interface SchedulesData {
  schedules: ScheduleView[];
  /** Each running Schedule's next turns after Next week, by Schedule id. */
  previews: Record<string, Turn[]>;
  /** Each Schedule's Chores on the board due today or later, by Schedule id, by date. */
  board: Record<string, BoardOccurrence[]>;
  /** Each Schedule's skips for today or later, by Schedule id, by date. */
  skips: Record<string, SkipView[]>;
  /** Every current or future unavailable range in the Household. */
  unavailability: UnavailabilityView[];
}

/** Turns previewed per running Schedule after Next week. */
const UPCOMING_TURNS = 3;
/** At most this many Schedules and unavailable ranges are read. */
const LIMIT = 200;
/** Generation runs in batches; a board load asks for at most this many. */
const MAX_BATCHES = 5;

/** The Household's Schedules (running first) and unavailable dates ending `today` or later. */
export async function loadSchedules(client: SupabaseClient, householdId: string, today: IsoDate): Promise<SchedulesData> {
  const [schedules, rotations, away, previews, board, skips] = await Promise.all([
    client
      .from("schedules")
      .select("id, name, room, notes, effort, starts_on, weekdays, interval_weeks, is_general, next_position, stopped_at, paused_at")
      .eq("household_id", householdId)
      .order("stopped_at", { ascending: false, nullsFirst: true })
      .order("created_at")
      .limit(LIMIT),
    client
      .from("schedule_rotations")
      .select("schedule_id, member_id, position")
      .eq("household_id", householdId)
      .order("position")
      .limit(LIMIT * 10),
    client
      .from("unavailability")
      .select("id, member_id, starts_on, ends_on")
      .eq("household_id", householdId)
      .gte("ends_on", today)
      .order("starts_on")
      .limit(LIMIT),
    client.rpc("schedule_previews", { p_household: householdId, p_today: today, p_count: UPCOMING_TURNS }),
    client
      .from("chores")
      .select("id, schedule_id, occurrence_on, due_date, assignee_id, done")
      .eq("household_id", householdId)
      .not("schedule_id", "is", null)
      .is("deleted_at", null)
      .gte("due_date", today)
      .order("due_date")
      .limit(LIMIT * 5),
    client
      .from("schedule_skips")
      .select("schedule_id, occurrence_on, chore_id, consumed_at")
      .eq("household_id", householdId)
      .gte("occurrence_on", today)
      .order("occurrence_on")
      .limit(LIMIT * 5),
  ]);
  if (schedules.error) throw schedules.error;
  if (rotations.error) throw rotations.error;
  if (away.error) throw away.error;
  if (previews.error) throw previews.error;
  if (board.error) throw board.error;
  if (skips.error) throw skips.error;
  const upcoming = (previews.data ?? {}) as Record<string, RawTurn[]>;
  return {
    previews: Object.fromEntries(Object.entries(upcoming).map(([id, turns]) => [id, turns.map(toTurn)])),
    schedules: schedules.data.map((s) => ({
      id: s.id,
      name: s.name,
      room: s.room,
      notes: s.notes,
      effort: s.effort as Effort,
      startsOn: s.starts_on,
      weekdays: s.weekdays,
      intervalWeeks: s.interval_weeks,
      isGeneral: s.is_general,
      nextPosition: s.next_position,
      stoppedAt: s.stopped_at,
      pausedAt: s.paused_at,
      slots: rotations.data
        .filter((r) => r.schedule_id === s.id)
        .map((r) => ({ memberId: r.member_id, position: r.position })),
    })),
    board: groupBy(board.data, (c) => c.schedule_id as string, (c) => ({
      choreId: c.id,
      occurrenceOn: c.occurrence_on as IsoDate,
      dueDate: c.due_date,
      assigneeId: c.assignee_id,
      done: c.done,
    })),
    skips: groupBy(skips.data, (k) => k.schedule_id, (k) => ({
      occurrenceOn: k.occurrence_on,
      choreId: k.chore_id,
      undoable: k.chore_id !== null || k.consumed_at === null,
    })),
    unavailability: away.data.map((u) => ({
      id: u.id,
      memberId: u.member_id,
      startsOn: u.starts_on,
      endsOn: u.ends_on,
    })),
  };
}

/**
 * Creates the Chores the Household's Schedules have due in This week and Next
 * week. Safe to call on every load: once they exist it does nothing (and
 * takes no lock). Failures are left to the next load.
 */
export async function generateScheduledChores(client: SupabaseClient, householdId: string, today: IsoDate) {
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const { data, error } = await client.rpc("generate_schedule_chores", { p_household: householdId, p_today: today });
    if (error || !(data as { more?: boolean } | null)?.more) return;
  }
}

function groupBy<R, V>(rows: readonly R[], key: (row: R) => string, value: (row: R) => V): Record<string, V[]> {
  const groups: Record<string, V[]> = {};
  for (const row of rows) (groups[key(row)] ??= []).push(value(row));
  return groups;
}

interface RawTurn {
  date: IsoDate;
  member_id: string | null;
  skipped?: boolean;
}

const toTurn = (t: RawTurn): Turn => (t.skipped ? { date: t.date, memberId: t.member_id, skipped: true } : { date: t.date, memberId: t.member_id });

export interface ScheduleDraft {
  startsOn: IsoDate;
  weekdays: number[];
  intervalWeeks: number;
  /** A Rotation group in turn order, or null for everyone. */
  members: string[] | null;
}

/**
 * The first `count` occurrences a draft Schedule would have and whose turn
 * each would be, worked out by the database exactly as creating it would.
 * Returns the database error's code on failure (e.g. invalid_weekdays).
 */
export async function previewSchedule(
  client: SupabaseClient,
  householdId: string,
  today: IsoDate,
  draft: ScheduleDraft,
  count = 6,
): Promise<{ turns: Turn[] } | { error: { message: string } }> {
  const { data, error } = await client.rpc("preview_schedule", {
    p_household: householdId,
    p_today: today,
    p_starts_on: draft.startsOn,
    p_weekdays: draft.weekdays,
    p_interval_weeks: draft.intervalWeeks,
    p_members: draft.members,
    p_count: count,
  });
  if (error) return { error };
  return { turns: ((data ?? []) as RawTurn[]).map(toTurn) };
}
