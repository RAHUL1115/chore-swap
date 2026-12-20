"use server";

import { createClient } from "@/lib/supabase/server";
import { createSchedule, type CreateScheduleResult, type NewSchedule } from "@/lib/schedules/create";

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
