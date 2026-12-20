import { z } from "zod";
import { sameWeek, type IsoDate } from "./dates";
import type { RuleChore } from "./types";

/**
 * Weekly goal progress (spec 5, "Shared progress"): completed Effort over all
 * non-deleted Effort due in the Monday–Sunday week, Unassigned chores
 * included, so leaving work unassigned can't inflate it. Weekly totals are a
 * separate thing and stay unchanged. Mirrors private.goal_progress in SQL.
 */
export interface GoalProgress {
  /** Effort of the week's completed Chores. */
  done: number;
  /** Effort of every non-deleted Chore due that week, Unassigned included. */
  total: number;
  /** Whole percent, rounded down, so 100 shows only when everything is done. */
  percent: number;
  /** done / total is at least the target (never in an empty week). */
  reached: boolean;
  /** Nothing is planned for the week. */
  empty: boolean;
}

/** The parts of a Chore progress looks at (board Chores are never deleted). */
export type GoalChore = Pick<RuleChore, "dueDate" | "effort" | "done"> & { deleted?: boolean };

export function goalProgress(chores: readonly GoalChore[], weekStart: IsoDate, targetPercent: number): GoalProgress {
  let done = 0;
  let total = 0;
  for (const c of chores) {
    if (c.deleted || !sameWeek(c.dueDate, weekStart)) continue;
    total += c.effort;
    if (c.done) done += c.effort;
  }
  if (total === 0) return { done, total, percent: 0, reached: false, empty: true };
  return {
    done,
    total,
    percent: Math.floor((done * 100) / total),
    // Integer comparison: no rounding can claim a target that isn't met.
    reached: done * 100 >= targetPercent * total,
    empty: false,
  };
}

/** Mirrors the household_goals checks and private.clean_goal_reward in SQL. */
export const GOAL_LIMITS = {
  targetMin: 1,
  targetMax: 100,
  basicTarget: 100,
  rewardMax: 80,
} as const;

/** Currency symbols: a reward is non-monetary (redeemable or money rewards are out of scope). */
const MONEY = /[₹$€£¥]/;

/** Checks a weekly goal being set: a whole-percent target and an optional non-monetary reward. */
export const goalInputSchema = z.object({
  targetPercent: z
    .number()
    .int("Choose a whole percentage.")
    .min(GOAL_LIMITS.targetMin, "Choose a target from 1% to 100%.")
    .max(GOAL_LIMITS.targetMax, "Choose a target from 1% to 100%."),
  reward: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || null : (v ?? null)),
    z
      .string()
      .max(GOAL_LIMITS.rewardMax, `Keep the reward to ${GOAL_LIMITS.rewardMax} characters.`)
      .refine((r) => !MONEY.test(r), "Rewards aren't money: try something to do together, like choosing movie night.")
      .nullable(),
  ),
});

export type GoalInput = z.output<typeof goalInputSchema>;

/** The basic goal (100%, no reward) is free; a custom target or a reward is Household Pro. */
export function goalNeedsPro(goal: GoalInput): boolean {
  return goal.targetPercent !== GOAL_LIMITS.basicTarget || goal.reward !== null;
}

/** The goal as it counts: without Pro, always the basic goal (mirrors private.goal_target). */
export function effectiveGoal(goal: GoalInput, pro: boolean): GoalInput {
  return pro ? goal : { targetPercent: GOAL_LIMITS.basicTarget, reward: null };
}

export type CelebrationMoment = "animated" | "still" | null;

/**
 * Whether this Member sees the celebration now: only for the current week,
 * once the Household's goal is reached and the database has recorded it (at
 * most once per Household goal and week), while it's still reached (an undo
 * shows plain progress), never twice, and never to a Member who opted out.
 * Reduced motion, chosen by the Member or the device, makes it still.
 */
export function celebrationMoment(s: {
  isCurrentWeek: boolean;
  reached: boolean;
  celebrated: boolean;
  seen: boolean;
  showCelebrations: boolean;
  reduceMotion: boolean;
  prefersReducedMotion: boolean;
}): CelebrationMoment {
  if (!s.isCurrentWeek || !s.reached || !s.celebrated || s.seen || !s.showCelebrations) return null;
  return s.reduceMotion || s.prefersReducedMotion ? "still" : "animated";
}

/** What a tab remembers having claimed: per Member (the Demo owner switches between them) and goal. */
export function celebrationKey(memberId: string, goalId: string): string {
  return `${memberId}:${goalId}`;
}

/**
 * Whether this tab should try to claim a goal's celebration for the acting
 * Member (claim_goal_celebration, atomic: only one tab or device wins). Once a
 * tab has tried for that Member and goal it never tries again, so closing the
 * celebration, a stale "seen" list or a repeated live event can't bring it back.
 */
export function shouldClaimCelebration(
  moment: CelebrationMoment,
  memberId: string | null,
  goalId: string | null,
  consumed: ReadonlySet<string>,
): boolean {
  return moment !== null && memberId !== null && goalId !== null && !consumed.has(celebrationKey(memberId, goalId));
}

/** Whether to ask the database to record that this week's active goal was reached (it checks again). */
export function shouldRecordReached(s: {
  isCurrentWeek: boolean;
  active: boolean;
  reached: boolean;
  celebrated: boolean;
}): boolean {
  return s.isCurrentWeek && s.active && s.reached && !s.celebrated;
}
