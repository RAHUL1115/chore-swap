import type { SupabaseClient } from "@supabase/supabase-js";
import { errorCode } from "@/lib/errors/codes";
import { householdProFromStatus, NO_PRO, type HouseholdPro } from "./offer";
import { NO_PURCHASE, purchaseFromStatus, type PurchaseStatus } from "./purchase";
import { demoPracticeFromStatus, NO_DEMO_CHECKOUT, type DemoCheckoutStatus } from "./demo-practice";

/**
 * Household Pro checks for server code (Server Components, Server Actions,
 * Route Handlers). Pass the request's own Supabase client
 * (`await createClient()` from lib/supabase/server), never the secret key:
 * the database answers for the signed-in Account, so a forged browser flag or
 * another Account's Member id unlocks nothing. These are the server half of
 * the gate; every paid database function also checks for itself
 * (private.act_as_pro, private.require_pro_reader).
 */

/** The Household's Pro status for the signed-in Account; no Pro and no checkout if they can't see it. */
export async function getHouseholdPro(supabase: SupabaseClient, householdId: string): Promise<HouseholdPro> {
  const { data, error } = await supabase.rpc("household_pro_status", { p_household: householdId });
  return error ? NO_PRO : householdProFromStatus(data);
}

export type ProAccess =
  | { ok: true; householdId: string }
  | { ok: false; code: "not_allowed" | "household_archived" | "pro_required" | "failed" };

/**
 * Whether the signed-in Account may use a paid feature as this Member: they
 * may act as the active Member, the Household isn't archived, and it has Pro.
 * Run it before a paid server action does anything else.
 */
export async function requireHouseholdPro(supabase: SupabaseClient, actorId: string): Promise<ProAccess> {
  const { data, error } = await supabase.rpc("check_pro_access", { p_actor: actorId });
  if (error) {
    const code = errorCode(error);
    return {
      ok: false,
      code: code === "not_allowed" || code === "household_archived" || code === "pro_required" ? code : "failed",
    };
  }
  const householdId = (data as { household_id?: unknown } | null)?.household_id;
  return typeof householdId === "string" ? { ok: true, householdId } : { ok: false, code: "failed" };
}

/** The Household's purchase status (order, split preview, history) for the signed-in Account; nothing if they can't see it. */
export async function getProPurchase(supabase: SupabaseClient, householdId: string): Promise<PurchaseStatus> {
  const { data, error } = await supabase.rpc("pro_purchase_status", { p_household: householdId });
  return error ? NO_PURCHASE : purchaseFromStatus(data);
}

/** The Demo household's checkout practice and split preview for its owner; nothing for anyone else or a real Household. */
export async function getDemoCheckout(supabase: SupabaseClient, householdId: string): Promise<DemoCheckoutStatus> {
  const { data, error } = await supabase.rpc("demo_checkout_status", { p_household: householdId });
  return error ? NO_DEMO_CHECKOUT : demoPracticeFromStatus(data);
}
