import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { HouseholdListing } from "@/lib/household/households";

/**
 * Every Household the signed-in person can see (row-level security decides
 * which), for the Households page. `mine` is only their own Member record, for
 * the Admin mark. Only the Admin can read a Household's Invites, so everyone
 * else gets 0 pending. Invite columns are named: nobody may read token_hash.
 * Null when the read fails.
 */
export async function loadHouseholds(
  client: SupabaseClient<Database>,
  accountId: string,
  now: Date,
): Promise<HouseholdListing[] | null> {
  const { data, error } = await client
    .from("households")
    .select("id, name, is_demo, members(count), mine:members(is_admin), pending:invites(expires_at)")
    .eq("mine.account_id", accountId)
    .is("pending.used_at", null)
    .is("pending.cancelled_at", null)
    .gt("pending.expires_at", now.toISOString())
    .order("created_at");
  if (error || !data) return null;
  return data.map((h) => ({
    id: h.id,
    name: h.name,
    isDemo: h.is_demo,
    memberCount: h.members[0]?.count ?? 0,
    isAdmin: h.mine.some((m) => m.is_admin),
    pendingInviteCount: h.pending.length,
  }));
}
