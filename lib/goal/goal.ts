import { GOAL_LIMITS, type GoalInput, type IsoDate } from "@/lib/rules";

/** One week's goal as read from household_goals. */
export interface WeeklyGoal {
  id: string;
  /** The week's Monday. */
  weekStart: IsoDate;
  targetPercent: number;
  reward: string | null;
  /** False once a Member turned it off for the week. */
  active: boolean;
  /** When the database recorded the goal as reached (at most once per Household goal and week). */
  celebratedAt: string | null;
}

export interface CelebrationPreferences {
  showCelebrations: boolean;
  reduceMotion: boolean;
}

export const DEFAULT_PREFERENCES: CelebrationPreferences = { showCelebrations: true, reduceMotion: false };

/**
 * What the goal form starts from for a week: that week's own goal, else the
 * latest earlier one (opting in is weekly, renewing is one step), else the
 * basic goal.
 */
export function goalDraft(goals: readonly WeeklyGoal[], weekStart: IsoDate): GoalInput {
  const own = goals.find((g) => g.weekStart === weekStart);
  const earlier = goals.filter((g) => g.weekStart < weekStart).sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0];
  const from = own ?? earlier;
  return from
    ? { targetPercent: from.targetPercent, reward: from.reward }
    : { targetPercent: GOAL_LIMITS.basicTarget, reward: null };
}
