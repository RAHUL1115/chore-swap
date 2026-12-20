import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, type IsoDate } from "@/lib/rules";
import { DEFAULT_PREFERENCES, type CelebrationPreferences, type WeeklyGoal } from "./goal";

export interface GoalData {
  /** This week's and next week's goals, plus the latest earlier one (the default for a new week). */
  goals: WeeklyGoal[];
  /** Goals whose celebration this Member has already seen, on any device. */
  seenGoalIds: string[];
  /** This Member's own celebration preferences. */
  preferences: CelebrationPreferences;
}

/** Reads a Household's goal data for one Member. Row-level security limits it to Households they can see. */
export async function loadGoalData(
  supabase: SupabaseClient,
  householdId: string,
  memberId: string | null,
  thisWeek: IsoDate,
): Promise<GoalData> {
  const [goals, seen, prefs] = await Promise.all([
    supabase
      .from("household_goals")
      .select("id, week_start, target_percent, reward, active, celebrated_at")
      .eq("household_id", householdId)
      .lte("week_start", addDays(thisWeek, 7))
      .order("week_start", { ascending: false })
      .limit(3),
    memberId
      ? supabase.from("goal_celebrations_seen").select("goal_id").eq("household_id", householdId).eq("member_id", memberId)
      : Promise.resolve({ data: [] as { goal_id: string }[], error: null }),
    memberId
      ? supabase
          .from("celebration_preferences")
          .select("show_celebrations, reduce_motion")
          .eq("member_id", memberId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (goals.error) throw goals.error;
  if (seen.error) throw seen.error;
  if (prefs.error) throw prefs.error;
  return {
    goals: (goals.data ?? []).map((g) => ({
      id: g.id,
      weekStart: g.week_start,
      targetPercent: g.target_percent,
      reward: g.reward,
      active: g.active,
      celebratedAt: g.celebrated_at,
    })),
    seenGoalIds: (seen.data ?? []).map((s) => s.goal_id),
    preferences: prefs.data
      ? { showCelebrations: prefs.data.show_celebrations, reduceMotion: prefs.data.reduce_motion }
      : DEFAULT_PREFERENCES,
  };
}
