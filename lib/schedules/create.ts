import type { SupabaseClient } from "@supabase/supabase-js";
import { errorCode } from "@/lib/errors/codes";
import { requireHouseholdPro } from "@/lib/pro/server";
import { isCustomSchedule } from "./recurrence";

export interface NewSchedule {
  actorId: string;
  today: string;
  name: string;
  startsOn: string;
  effort: number;
  room: string | null;
  notes: string | null;
  /** ISO weekdays (1 = Monday). */
  weekdays: number[];
  intervalWeeks: number;
  /** A Rotation group in turn order, or null for everyone. */
  members: string[] | null;
}

/** `code` is a database error code (see lib/schedules#scheduleActionError), or "failed". */
export type CreateScheduleResult = { ok: true; id: string } | { ok: false; code: string };

/**
 * Creates a Schedule as the signed-in Account. A custom Schedule (chosen
 * weekdays, an interval or a Rotation group) is checked for Household Pro
 * here first, the server half of the gate; create_schedule checks again
 * itself. Pass the request's own Supabase client, never the secret key.
 */
export async function createSchedule(supabase: SupabaseClient, input: NewSchedule): Promise<CreateScheduleResult> {
  if (isCustomSchedule(input)) {
    const access = await requireHouseholdPro(supabase, input.actorId);
    if (!access.ok) return { ok: false, code: access.code };
  }
  const { data, error } = await supabase.rpc("create_schedule", {
    p_actor: input.actorId,
    p_today: input.today,
    p_name: input.name,
    p_starts_on: input.startsOn,
    p_effort: input.effort,
    p_room: input.room,
    p_notes: input.notes,
    p_members: input.members,
    p_weekdays: input.weekdays,
    p_interval_weeks: input.intervalWeeks,
  });
  if (error) return { ok: false, code: errorCode(error) ?? "failed" };
  return typeof data === "string" ? { ok: true, id: data } : { ok: false, code: "failed" };
}
