import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { HouseholdListing } from "@/lib/household/households";

/**
 * Every Household the signed-in person can see (row-level security decides
 * which), for the Households page: its current Members (Former Members aren't
 * counted) and the person's own pending Invites (row-level security shows each
 * Member only the Invites they created). Invite columns are named: nobody may
 * read token_hash. Null when the read fails.
 */
export async function loadHouseholds(client: SupabaseClient<Database>, now: Date): Promise<HouseholdListing[] | null> {
  const { data, error } = await client
    .from("households")
    .select("id, name, is_demo, archived_at, members!members_household_id_fkey(count), pending:invites(expires_at)")
    .is("members.left_at", null)
    .is("pending.used_at", null)
    .is("pending.cancelled_at", null)
    .gt("pending.expires_at", now.toISOString())
    .order("created_at");
  if (error || !data) return null;
  return data.map((h) => ({
    id: h.id,
    name: h.name,
    isDemo: h.is_demo,
    archived: h.archived_at !== null,
    memberCount: h.members[0]?.count ?? 0,
    pendingInviteCount: h.pending.length,
  }));
}
