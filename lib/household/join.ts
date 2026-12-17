import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { errorCode } from "@/lib/errors/codes";
import { acceptInviteError } from "@/lib/household/errors";

export type JoinResult =
  | { ok: true; householdId: string }
  | { ok: false; code: string | undefined; message: string };

/**
 * Accepts an Invite as the signed-in person, then makes sure they have their
 * Demo household (as sign-in and sign-up do through /start), whether or not
 * the Invite worked. The Demo household is best effort: the Households page
 * offers to create it if it's missing, so failing to make it fails nothing.
 */
export async function joinHousehold(
  client: SupabaseClient<Database>,
  token: string,
  today: string,
): Promise<JoinResult> {
  const { data, error } = await client.rpc("accept_invite", { p_token: token });
  await client.rpc("create_my_demo", { p_today: today });
  if (error || !data) {
    return { ok: false, code: errorCode(error), message: acceptInviteError(error) };
  }
  return { ok: true, householdId: data };
}
