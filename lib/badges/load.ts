import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_PREFERENCES, type CelebrationPreferences } from "@/lib/goal/goal";
import type { Badge, BadgeCounts, BadgeKind } from "@/lib/rules";

/** How many of the newest standing badges are read to find unseen ones (the claim itself takes them all). */
const RECENT = 50;

export interface BadgeData {
  /** This Member's standing badges per kind (revoked ones never count). */
  counts: BadgeCounts;
  /** Ids of the newest standing badges, to drop a moment whose badge was revoked meanwhile. */
  standingIds: string[];
  /** Ids of standing badges whose moment hasn't been claimed yet on any device. */
  unseenIds: string[];
  /** This Member's celebration preferences, shared with the weekly goal. */
  preferences: CelebrationPreferences;
}

/** Reads one Member's badges. Row-level security shows a badge only to its recipient. */
export async function loadBadgeData(supabase: SupabaseClient, householdId: string, memberId: string): Promise<BadgeData> {
  const standing = () =>
    supabase.from("badges").select("id", { count: "exact", head: true }).eq("member_id", memberId).is("revoked_at", null);
  const [cover, recurring, recent, prefs] = await Promise.all([
    standing().eq("kind", "cover_taken"),
    standing().eq("kind", "recurring_done"),
    supabase
      .from("badges")
      .select("id, seen_at")
      .eq("household_id", householdId)
      .eq("member_id", memberId)
      .is("revoked_at", null)
      .order("awarded_at", { ascending: false })
      .limit(RECENT),
    supabase
      .from("celebration_preferences")
      .select("show_celebrations, reduce_motion")
      .eq("member_id", memberId)
      .maybeSingle(),
  ]);
  for (const r of [cover, recurring, recent, prefs]) if (r.error) throw r.error;
  const rows = recent.data ?? [];
  return {
    counts: { cover_taken: cover.count ?? 0, recurring_done: recurring.count ?? 0 },
    standingIds: rows.map((r) => r.id),
    unseenIds: rows.filter((r) => !r.seen_at).map((r) => r.id),
    preferences: prefs.data
      ? { showCelebrations: prefs.data.show_celebrations, reduceMotion: prefs.data.reduce_motion }
      : DEFAULT_PREFERENCES,
  };
}

/**
 * Claims this Member's unseen badges for their one-time moment (atomic: another
 * device gets none). Null when the claim failed, so the caller can try again.
 */
export async function claimBadgeMoments(supabase: SupabaseClient, memberId: string): Promise<Badge[] | null> {
  const { data, error } = await supabase.rpc("claim_badge_moments", { p_actor: memberId });
  if (error) return null;
  return ((data ?? []) as { id: string; kind: BadgeKind; chore_name: string; awarded_at: string }[]).map((b) => ({
    id: b.id,
    kind: b.kind,
    choreName: b.chore_name,
    awardedAt: b.awarded_at,
  }));
}
