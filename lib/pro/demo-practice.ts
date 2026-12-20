import { byErrorCode, SAVE_FAILED } from "@/lib/errors/codes";
import { PRO_PRICE, PRO_PRICE_LABEL } from "./offer";
import { previewFrom, PURCHASE_ERRORS, sharesFrom, type ProShare, type PurchasePreview, type StatusTone } from "./purchase";

/**
 * Checkout practice in the Demo household (S5-T11, story 25). The Demo already
 * explores every Pro feature; here its owner practises the purchase: confirm
 * a split, then make the simulated payment succeed, cancel or fail. It all
 * happens in the database (demo_checkout_status, start_demo_checkout,
 * finish_demo_checkout): no order, no entitlement, and the payment service is
 * never contacted (docs/specs/01-database-design.md, "Spec 5 decisions: Demo practice").
 */

export type DemoPracticeStatus = "pending" | "succeeded" | "cancelled" | "failed";

export interface DemoPractice {
  /** This practice's own id: finishing names it, so a stale tab can't end a newer one. */
  id: string;
  status: DemoPracticeStatus;
  purchaserId: string;
  amount: number;
  currency: string;
  split: "equal" | "exact";
  shares: ProShare[];
  /** The practice Shared expense, after a success. */
  expenseId: string | null;
  startedAt: string;
  resolvedAt: string | null;
}

export interface DemoCheckoutStatus {
  practice: DemoPractice | null;
  /** The default split for the Demo members now. */
  preview: PurchasePreview | null;
}

export const NO_DEMO_CHECKOUT: DemoCheckoutStatus = { practice: null, preview: null };

const STATUSES: readonly DemoPracticeStatus[] = ["pending", "succeeded", "cancelled", "failed"];

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : null);

function practiceFrom(value: unknown): DemoPractice | null {
  if (!isRow(value) || typeof value.id !== "string" || !STATUSES.includes(value.status as DemoPracticeStatus)) return null;
  return {
    id: value.id,
    status: value.status as DemoPracticeStatus,
    purchaserId: str(value.purchaser_id) ?? "",
    amount: typeof value.amount === "number" ? value.amount : PRO_PRICE.amountMinor,
    currency: str(value.currency) ?? PRO_PRICE.currency,
    split: value.split === "exact" ? "exact" : "equal",
    shares: sharesFrom(value.shares),
    expenseId: str(value.expense_id),
    startedAt: str(value.started_at) ?? "",
    resolvedAt: str(value.resolved_at),
  };
}

/** Reads `demo_checkout_status`'s result. Anything unexpected reads as nothing to show. */
export function demoPracticeFromStatus(value: unknown): DemoCheckoutStatus {
  if (!isRow(value)) return NO_DEMO_CHECKOUT;
  return { practice: practiceFrom(value.practice), preview: previewFrom(value.preview) };
}

/** The practice in words. */
export function demoPracticeText(
  practice: DemoPractice,
  members: readonly { id: string; name: string }[],
  viewerId: string | null,
): { tone: StatusTone; title: string; detail: string } {
  const purchaser = members.find((m) => m.id === practice.purchaserId)?.name ?? "A Demo member";
  switch (practice.status) {
    case "pending":
      return {
        tone: "pending",
        title: "Practice checkout open",
        detail:
          viewerId === practice.purchaserId
            ? "Choose what the payment does: succeed, cancel or fail. This is the Demo, so nothing is paid and no payment service is contacted."
            : `${purchaser} started it. Act as ${purchaser} to finish it. Nothing is paid in the Demo.`,
      };
    case "succeeded":
      return {
        tone: "done",
        title: "Practice upgrade complete",
        detail: `${purchaser} paid ${PRO_PRICE_LABEL} (simulated) and is the Payer of the Shared expense "Household Pro upgrade (practice)": see it under Money. A real Household would now have Household Pro. Reset the Demo to practise again.`,
      };
    case "cancelled":
      return {
        tone: "neutral",
        title: "Practice checkout cancelled",
        detail: "Nothing was paid and nothing changed. You can practise again.",
      };
    case "failed":
      return {
        tone: "problem",
        title: "Practice payment failed",
        detail: "The simulated payment failed, so nothing was paid and nothing changed. You can try again.",
      };
  }
}

const PRACTICE_ERRORS: Readonly<Record<string, string>> = {
  ...PURCHASE_ERRORS,
  practice_complete: "You've already practised a successful upgrade. Reset the Demo to practise again.",
  practice_not_found: "There's no practice checkout to finish. Reload the page.",
  not_purchaser: "Only the Member who started this practice can finish it.",
  invalid_outcome: "Choose whether the payment succeeds, is cancelled or fails.",
  practice_changed: "This practice checkout has changed in another tab or window. Here is the current one.",
  invalid_today: "Your device's date looks wrong. Check it and try again.",
};

/** A readable reason a practice action failed. */
export const demoPracticeError = byErrorCode(PRACTICE_ERRORS, SAVE_FAILED);
