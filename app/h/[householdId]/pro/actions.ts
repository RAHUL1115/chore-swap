"use server";

import { createClient } from "@/lib/supabase/server";
import { beginCheckout, refreshPurchase, type BeginOutcome } from "@/lib/pro/checkout";
import { checkoutDeps } from "@/lib/pro/checkout-server";

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

/**
 * Starts or resumes the signed-in purchaser's simulated checkout (reachable
 * by direct POST, so nothing from the browser is trusted). The Account comes
 * from the verified session; the database checks it acts as the order's
 * purchaser. Refused while new checkout is switched off: the order stays
 * initiated and nothing is sent.
 */
export async function startCheckoutAction(input: { actorId: string; orderId: string }): Promise<BeginOutcome> {
  if (!input || !isId(input.actorId) || !isId(input.orderId)) return { kind: "error", code: "failed" };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { kind: "error", code: "not_allowed" };
  try {
    return await beginCheckout(checkoutDeps(), { accountId: data.user.id, actorId: input.actorId, orderId: input.orderId });
  } catch {
    return { kind: "error", code: "failed" };
  }
}

/**
 * "Refresh status", and coming back from checkout: verifies the Household's
 * open payments with the gateway now. Any current Member may (checked with
 * their own session first).
 */
export async function refreshCheckoutAction(input: { householdId: string }): Promise<{ ok: boolean }> {
  if (!input || !isId(input.householdId)) return { ok: false };
  const supabase = await createClient();
  const { error } = await supabase.rpc("pro_purchase_status", { p_household: input.householdId });
  if (error) return { ok: false };
  try {
    await refreshPurchase(checkoutDeps(), input.householdId);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
