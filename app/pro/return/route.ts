import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refreshPurchase } from "@/lib/pro/checkout";
import { checkoutDepsOrNull } from "@/lib/pro/checkout-server";
import { returnHousehold, shouldRefreshOnReturn, type ReturnOrder } from "@/lib/pro/return";

/**
 * GET /pro/return: where MockGateway sends the buyer after checkout (set as
 * the gateway's return URL in the MockGateway dashboard; one fixed URL for
 * every Household). Finds the signed-in Account's latest order with checkout
 * under way, checks its payment with the gateway now, and lands on that
 * Household's Pro page. Nothing in the query string is trusted.
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.redirect(new URL("/sign-in", request.url));

  const members = await supabase.from("members").select("id").eq("account_id", data.user.id).is("left_at", null);
  const ids = (members.data ?? []).map((m) => m.id as string);
  let orders: ReturnOrder[] = [];
  if (ids.length > 0) {
    const read = await supabase
      .from("pro_orders")
      .select("household_id, status, updated_at")
      .in("purchaser_id", ids)
      .order("updated_at", { ascending: false })
      .limit(10);
    orders = (read.data ?? []) as ReturnOrder[];
  }

  const householdId = returnHousehold(orders);
  if (!householdId) return NextResponse.redirect(new URL("/households", request.url));

  const latest = orders.find((o) => o.household_id === householdId);
  const deps = checkoutDepsOrNull();
  if (deps && latest && shouldRefreshOnReturn(latest.status)) {
    try {
      await refreshPurchase(deps, householdId);
    } catch {
      // The Pro page still shows the status and offers "Refresh status".
    }
  }
  return NextResponse.redirect(new URL(`/h/${householdId}/pro`, request.url));
}
