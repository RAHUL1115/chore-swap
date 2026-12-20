import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_PREFERENCES, type CelebrationPreferences } from "@/lib/goal/goal";
import type { Badge, BadgeKind } from "@/lib/rules";

export interface BadgeData {
  /** This Member's own badges, newest first, revoked ones included (never shown). */
  badges: Badge[];
  /** Ids of standing badges whose moment hasn't been claimed yet on any device. */
  unseenIds: string[];
  /** This Member's celebration preferences, shared with the weekly goal. */
  preferences: CelebrationPreferences;
}

/** Reads one Member's badges. Row-level security shows a badge only to its recipient. */
export async function loadBadgeData(supabase: SupabaseClient, householdId: string, memberId: string): Promise<BadgeData> {
  const [badges, prefs] = await Promise.all([
    supabase
      .from("badges")
      .select("id, kind, awarded_at, revoked_at, seen_at, chores(name)")
      .eq("household_id", householdId)
      .eq("member_id", memberId)
      .order("awarded_at", { ascending: false }),
    supabase
      .from("celebration_preferences")
      .select("show_celebrations, reduce_motion")
      .eq("member_id", memberId)
      .maybeSingle(),
  ]);
  if (badges.error) throw badges.error;
  if (prefs.error) throw prefs.error;
  const rows = (badges.data ?? []) as unknown as {
    id: string;
    kind: BadgeKind;
    awarded_at: string;
    revoked_at: string | null;
    seen_at: string | null;
    chores: { name: string } | null;
  }[];
  return {
    badges: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      choreName: r.chores?.name ?? "a chore",
      awardedAt: r.awarded_at,
      revoked: r.revoked_at !== null,
    })),
    unseenIds: rows.filter((r) => !r.seen_at && !r.revoked_at).map((r) => r.id),
    preferences: prefs.data
      ? { showCelebrations: prefs.data.show_celebrations, reduceMotion: prefs.data.reduce_motion }
      : DEFAULT_PREFERENCES,
  };
}

/** Claims this Member's unseen badges for their one-time moment (atomic: another device gets none). */
export async function claimBadgeMoments(supabase: SupabaseClient, memberId: string): Promise<Badge[]> {
  const { data, error } = await supabase.rpc("claim_badge_moments", { p_actor: memberId });
  if (error) return [];
  return ((data ?? []) as { id: string; kind: BadgeKind; chore_name: string; awarded_at: string }[]).map((b) => ({
    id: b.id,
    kind: b.kind,
    choreName: b.chore_name,
    awardedAt: b.awarded_at,
    revoked: false,
  }));
}
