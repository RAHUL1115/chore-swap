"use server";

import { createClient } from "@/lib/supabase/server";
import { createSchedule, type CreateScheduleResult, type NewSchedule } from "@/lib/schedules/create";
import {
  pauseSchedule,
  resumeSchedule,
  skipOccurrence,
  unskipOccurrence,
  type ManageResult,
  type OccurrenceInput,
  type SkipInput,
  type SkipResult,
} from "@/lib/schedules/manage";

const isText = (v: unknown): v is string => typeof v === "string";
const isNumberList = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isInteger(n));

/**
 * Creates a Schedule for the signed-in Account (reachable by direct POST, so
 * nothing from the browser is trusted): custom options are checked for
 * Household Pro on the server, then create_schedule checks everything again
 * with the same session.
 */
export async function createScheduleAction(input: NewSchedule): Promise<CreateScheduleResult> {
  if (
    !input ||
    !isText(input.actorId) ||
    !isText(input.today) ||
    !isText(input.name) ||
    !isText(input.startsOn) ||
    !Number.isInteger(input.effort) ||
    !(input.room === null || isText(input.room)) ||
    !(input.notes === null || isText(input.notes)) ||
    !isNumberList(input.weekdays) ||
    !Number.isInteger(input.intervalWeeks) ||
    !(input.members === null || (Array.isArray(input.members) && input.members.every(isText)))
  ) {
    return { ok: false, code: "failed" };
  }
  return createSchedule(await createClient(), {
    actorId: input.actorId,
    today: input.today,
    name: input.name,
    startsOn: input.startsOn,
    effort: input.effort,
    room: input.room,
    notes: input.notes,
    weekdays: input.weekdays,
    intervalWeeks: input.intervalWeeks,
    members: input.members,
  });
}

const BAD_INPUT = { ok: false as const, code: "failed" };

/** Skips one occurrence (Household Pro, checked here and again in skip_occurrence). */
export async function skipOccurrenceAction(input: SkipInput): Promise<SkipResult> {
  if (
    !input ||
    !isText(input.actorId) ||
    !isText(input.today) ||
    !isText(input.scheduleId) ||
    !isText(input.occurrenceOn) ||
    !(input.choreId === null || isText(input.choreId)) ||
    !(input.cancelRequestId === null || isText(input.cancelRequestId))
  ) {
    return BAD_INPUT;
  }
  return skipOccurrence(await createClient(), {
    actorId: input.actorId,
    today: input.today,
    scheduleId: input.scheduleId,
    occurrenceOn: input.occurrenceOn,
    choreId: input.choreId,
    cancelRequestId: input.cancelRequestId,
  });
}

/** Undoes a skip (Household Pro). */
export async function unskipOccurrenceAction(input: OccurrenceInput): Promise<ManageResult> {
  if (!input || !isText(input.actorId) || !isText(input.today) || !isText(input.scheduleId) || !isText(input.occurrenceOn)) {
    return BAD_INPUT;
  }
  return unskipOccurrence(await createClient(), {
    actorId: input.actorId,
    today: input.today,
    scheduleId: input.scheduleId,
    occurrenceOn: input.occurrenceOn,
  });
}

/** Pauses a Schedule (Household Pro). */
export async function pauseScheduleAction(input: { actorId: string; scheduleId: string }): Promise<ManageResult> {
  if (!input || !isText(input.actorId) || !isText(input.scheduleId)) return BAD_INPUT;
  return pauseSchedule(await createClient(), { actorId: input.actorId, scheduleId: input.scheduleId });
}

/** Resumes a paused Schedule from today (Household Pro). */
export async function resumeScheduleAction(input: { actorId: string; today: string; scheduleId: string }): Promise<ManageResult> {
  if (!input || !isText(input.actorId) || !isText(input.today) || !isText(input.scheduleId)) return BAD_INPUT;
  return resumeSchedule(await createClient(), { actorId: input.actorId, today: input.today, scheduleId: input.scheduleId });
}
