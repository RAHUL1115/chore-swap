import type { SupabaseClient } from "@supabase/supabase-js";
import type { Effort, IsoDate, RotationSlot, Unavailability } from "@/lib/rules";

export interface ScheduleView {
  id: string;
  name: string;
  room: string | null;
  notes: string | null;
  effort: Effort;
  startsOn: IsoDate;
  /** Made with everyone: Members who join later take turns too. */
  isGeneral: boolean;
  /** The Rotation position whose turn is next. */
  nextPosition: number;
  /** The Rotation's current Members, by position. */
  slots: RotationSlot[];
  stoppedAt: string | null;
}

export interface UnavailabilityView extends Unavailability {
  id: string;
}

export interface SchedulesData {
  schedules: ScheduleView[];
  /** Every current or future unavailable range in the Household. */
  unavailability: UnavailabilityView[];
}

/** At most this many Schedules and unavailable ranges are read. */
const LIMIT = 200;
/** Generation runs in batches; a board load asks for at most this many. */
const MAX_BATCHES = 5;

/** The Household's Schedules (running first) and unavailable dates ending `today` or later. */
export async function loadSchedules(client: SupabaseClient, householdId: string, today: IsoDate): Promise<SchedulesData> {
  const [schedules, rotations, away] = await Promise.all([
    client
      .from("schedules")
      .select("id, name, room, notes, effort, starts_on, is_general, next_position, stopped_at")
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
  ]);
  if (schedules.error) throw schedules.error;
  if (rotations.error) throw rotations.error;
  if (away.error) throw away.error;
  return {
    schedules: schedules.data.map((s) => ({
      id: s.id,
      name: s.name,
      room: s.room,
      notes: s.notes,
      effort: s.effort as Effort,
      startsOn: s.starts_on,
      isGeneral: s.is_general,
      nextPosition: s.next_position,
      stoppedAt: s.stopped_at,
      slots: rotations.data
        .filter((r) => r.schedule_id === s.id)
        .map((r) => ({ memberId: r.member_id, position: r.position })),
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
