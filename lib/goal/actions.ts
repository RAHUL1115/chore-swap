"use server";

import { createClient } from "@/lib/supabase/server";
import { requireHouseholdPro } from "@/lib/pro/server";
import { PRO_REQUIRED, HOUSEHOLD_ARCHIVED, NOT_ALLOWED, SAVE_FAILED } from "@/lib/errors/codes";
import { goalInputSchema, goalNeedsPro, isIsoDate } from "@/lib/rules";
import { goalActionError, type GoalError } from "./errors";

export type SaveGoalResult = { ok: true } | { ok: false; error: GoalError };

/**
 * Opts the Household in to a goal for this week or next week, or changes it.
 * A custom target or a reward is Household Pro: checked here on the server
 * with the request's own session (requireHouseholdPro), and again by
 * set_weekly_goal in the database, so a forged browser flag unlocks nothing.
 */
export async function saveWeeklyGoal(input: {
  actorId: string;
  today: string;
  weekStart: string;
  targetPercent: number;
  reward: string | null;
}): Promise<SaveGoalResult> {
  const parsed = goalInputSchema.safeParse({ targetPercent: input.targetPercent, reward: input.reward });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: { field: issue?.path[0] === "reward" ? "reward" : "targetPercent", message: issue?.message ?? SAVE_FAILED } };
  }
  if (typeof input.actorId !== "string" || !isIsoDate(input.today) || !isIsoDate(input.weekStart)) {
    return { ok: false, error: { message: SAVE_FAILED } };
  }

  const supabase = await createClient();
  if (goalNeedsPro(parsed.data)) {
    const access = await requireHouseholdPro(supabase, input.actorId);
    if (!access.ok) {
      const message =
        { pro_required: PRO_REQUIRED, household_archived: HOUSEHOLD_ARCHIVED, not_allowed: NOT_ALLOWED }[
          access.code as string
        ] ?? SAVE_FAILED;
      return { ok: false, error: { message } };
    }
  }

  const { error } = await supabase.rpc("set_weekly_goal", {
    p_actor: input.actorId,
    p_today: input.today,
    p_week_start: input.weekStart,
    p_target_percent: parsed.data.targetPercent,
    p_reward: parsed.data.reward,
  });
  return error ? { ok: false, error: goalActionError(error) } : { ok: true };
}
