import { byErrorCode, HOUSEHOLD_ARCHIVED, INVALID_TODAY, NOT_ALLOWED, PRO_REQUIRED, SAVE_FAILED } from "@/lib/errors/codes";
import { GOAL_LIMITS } from "@/lib/rules";

export type GoalField = "targetPercent" | "reward";

export interface GoalError {
  /** Set when the problem belongs beside one form field. */
  field?: GoalField;
  message: string;
}

/** The codes set_weekly_goal, stop_weekly_goal and the celebration functions raise. */
const BY_CODE: Record<string, GoalError> = {
  invalid_goal_target: { field: "targetPercent", message: "Choose a target from 1% to 100%." },
  invalid_reward: {
    field: "reward",
    message: `Keep the reward to ${GOAL_LIMITS.rewardMax} characters, and not money: try something to do together.`,
  },
  invalid_week: { message: "Goals can be set for this week or next week. Reload the page and try again." },
  goal_not_found: { message: "This week's goal was already turned off." },
  pro_required: { message: PRO_REQUIRED },
  not_allowed: { message: NOT_ALLOWED },
  household_archived: { message: HOUSEHOLD_ARCHIVED },
  invalid_today: { message: INVALID_TODAY },
};

/** A readable reason for a failed goal action. */
export const goalActionError = byErrorCode<GoalError>(BY_CODE, { message: SAVE_FAILED });
