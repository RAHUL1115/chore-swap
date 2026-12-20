/** An order the signed-in Account placed, as read for the checkout return page. */
export type ReturnOrder = { household_id: string; status: string; updated_at: string };

/** Statuses worth returning to: checkout started, so there's something to see. */
const RETURNABLE = new Set(["pending", "verified", "review_required", "finalized", "failed"]);

/**
 * The Household whose Pro page a buyer coming back from MockGateway should
 * land on: their most recently updated order with checkout under way or just
 * settled. Null when there is none (they land on their Households).
 */
export function returnHousehold(orders: readonly ReturnOrder[]): string | null {
  const candidates = orders.filter((o) => RETURNABLE.has(o.status));
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return candidates[0].household_id;
}

/** Whether the order may still change, so a gateway check is worth running now. */
export function shouldRefreshOnReturn(status: string): boolean {
  return status === "pending" || status === "verified";
}
