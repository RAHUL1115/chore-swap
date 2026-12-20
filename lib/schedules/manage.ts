import type { SupabaseClient } from "@supabase/supabase-js";
import { errorCode } from "@/lib/errors/codes";
import { requireHouseholdPro } from "@/lib/pro/server";

/**
 * Skip and pause (Household Pro). Each function checks Household Pro on the
 * server first, the server half of the gate; the database function checks
 * everything again with the same session. Pass the request's own Supabase
 * client, never the secret key. `code` is a database error code (see
 * lib/schedules#scheduleActionError), or "failed".
 */
export type ManageResult = { ok: true } | { ok: false; code: string };

export interface OccurrenceInput {
  actorId: string;
  today: string;
  scheduleId: string;
  /** The occurrence's original date. */
  occurrenceOn: string;
}

export interface SkipInput extends OccurrenceInput {
  /** The Chore on the board the Member saw for that date; null for a date still to come. */
  choreId: string | null;
  /** The pending swap or cover request on it the Member confirmed cancelling, if any. */
  cancelRequestId: string | null;
}

/**
 * skipped: done (choreId: the Chore taken off the board, or null). confirm:
 * nothing changed; the Chore is in this pending request, which skipping
 * would cancel, so ask and send its id back as cancelRequestId.
 */
export type SkipResult =
  | { ok: true; status: "skipped"; choreId: string | null }
  | { ok: true; status: "confirm"; requestId: string; requestKind: "swap" | "cover" }
  | { ok: false; code: string };

async function gate(supabase: SupabaseClient, actorId: string): Promise<{ ok: false; code: string } | null> {
  const access = await requireHouseholdPro(supabase, actorId);
  return access.ok ? null : { ok: false, code: access.code };
}

const failure = (error: { message: string }) => ({ ok: false as const, code: errorCode(error) ?? "failed" });

/** Skips one occurrence; a pending request on its Chore is cancelled only once confirmed by id. */
export async function skipOccurrence(supabase: SupabaseClient, input: SkipInput): Promise<SkipResult> {
  const refused = await gate(supabase, input.actorId);
  if (refused) return refused;
  const { data, error } = await supabase.rpc("skip_occurrence", {
    p_actor: input.actorId,
    p_today: input.today,
    p_schedule: input.scheduleId,
    p_occurrence_on: input.occurrenceOn,
    p_chore: input.choreId,
    p_cancel_request: input.cancelRequestId,
  });
  if (error) return failure(error);
  const result = data as { status?: string; chore_id?: string | null; request_id?: string; request_kind?: "swap" | "cover" } | null;
  if (result?.status === "confirm" && result.request_id) {
    return { ok: true, status: "confirm", requestId: result.request_id, requestKind: result.request_kind ?? "swap" };
  }
  if (result?.status !== "skipped") return { ok: false, code: "failed" };
  return { ok: true, status: "skipped", choreId: result.chore_id ?? null };
}

/** Undoes a skip: a waiting one is removed, a removed Chore comes back. */
export async function unskipOccurrence(supabase: SupabaseClient, input: OccurrenceInput): Promise<ManageResult> {
  const refused = await gate(supabase, input.actorId);
  if (refused) return refused;
  const { error } = await supabase.rpc("unskip_occurrence", {
    p_actor: input.actorId,
    p_today: input.today,
    p_schedule: input.scheduleId,
    p_occurrence_on: input.occurrenceOn,
  });
  return error ? failure(error) : { ok: true };
}

/** Pauses a Schedule: nothing more is generated; Chores on the board stay. */
export async function pauseSchedule(
  supabase: SupabaseClient,
  input: { actorId: string; scheduleId: string },
): Promise<ManageResult> {
  const refused = await gate(supabase, input.actorId);
  if (refused) return refused;
  const { error } = await supabase.rpc("pause_schedule", { p_actor: input.actorId, p_schedule: input.scheduleId });
  return error ? failure(error) : { ok: true };
}

/** Resumes a paused Schedule from today, without catching up on the dates that passed. */
export async function resumeSchedule(
  supabase: SupabaseClient,
  input: { actorId: string; today: string; scheduleId: string },
): Promise<ManageResult> {
  const refused = await gate(supabase, input.actorId);
  if (refused) return refused;
  const { error } = await supabase.rpc("resume_schedule", {
    p_actor: input.actorId,
    p_today: input.today,
    p_schedule: input.scheduleId,
  });
  return error ? failure(error) : { ok: true };
}
