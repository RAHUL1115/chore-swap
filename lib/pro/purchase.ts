import { byErrorCode, HOUSEHOLD_ARCHIVED, NOT_ALLOWED, SAVE_FAILED } from "@/lib/errors/codes";
import { isRow, num, oneOf, rows, str, strings } from "@/lib/json";
import { sharePreview } from "@/lib/money";
import { ALREADY_PRO, CHECKOUT_STATUSES, CHECKOUT_UNAVAILABLE, NOT_INR, PRO_PRICE, UNDER_REVIEW, PRO_PRICE_LABEL, type CheckoutAvailability } from "./offer";

/**
 * Household Pro purchase orders on screen (S5-T3): the split preview, the
 * Payer's edits, and the order status every Member sees. The database owns
 * the order (public.pro_purchase_status, confirm_pro_purchase,
 * cancel_pro_order, begin_pro_checkout); this only reads and words it
 * (docs/specs/01-database-design.md, "Spec 5 decisions: purchase orders").
 */

export type OrderStatus = "initiated" | "pending" | "verified" | "finalized" | "failed" | "cancelled" | "review_required";

export interface ProShare {
  memberId: string;
  /** INR paise. */
  amount: number;
}

export interface PurchaseAttempt {
  attemptNo: number;
  status: string;
  createdAt: string;
  completedAt: string | null;
}

export interface PurchaseOrder {
  id: string;
  reference: string;
  status: OrderStatus;
  purchaserId: string;
  amount: number;
  currency: string;
  split: "equal" | "exact";
  createdAt: string;
  expiresAt: string;
  cancelReason: string | null;
  /** Why a checkout failed (payment_failed, payment_cancelled, checkout_rejected, checkout_not_sent, refunded). */
  failureReason: string | null;
  /** Why the order is held for review (the first open issue). */
  reviewReason: string | null;
  /** The purchaser can finish it by confirming who shares the cost now. */
  reviewResolvable: boolean;
  /** In review: the Members who may share the cost now (the database's rule), in snapshot order. */
  reviewParticipants: string[];
  /** In review: the confirmed split can be kept as it is (nobody with a Share has left or rejoined). */
  reviewKeepable: boolean;
  /** An unstarted order that is stale or expired: any Member may confirm a fresh split instead. */
  replaceable: boolean;
  /** The linked Shared expense, once finalized. */
  expenseId: string | null;
  /** An unstarted order still matches the Household's current Members. */
  rosterCurrent: boolean;
  shares: ProShare[];
  attempts: PurchaseAttempt[];
}

/** The default split for the current Members, against the roster it was computed for. */
export interface PurchasePreview {
  rosterVersion: string;
  amount: number;
  shares: ProShare[];
}

export interface PurchaseStatus {
  pro: boolean;
  checkout: CheckoutAvailability;
  /** The Household's unresolved order, if any. */
  order: PurchaseOrder | null;
  /** While checkout is available. */
  preview: PurchasePreview | null;
  /** The most recent orders, newest first. */
  history: PurchaseOrder[];
}

const ORDER_STATUSES: readonly OrderStatus[] = [
  "initiated",
  "pending",
  "verified",
  "finalized",
  "failed",
  "cancelled",
  "review_required",
];
export const NO_PURCHASE: PurchaseStatus = { pro: false, checkout: "unavailable", order: null, preview: null, history: [] };

export function sharesFrom(value: unknown): ProShare[] {
  return rows(value).map((s) => ({ memberId: str(s.member_id) ?? "", amount: num(s.amount) }));
}

export function previewFrom(value: unknown): PurchasePreview | null {
  if (!isRow(value) || typeof value.roster_version !== "string") return null;
  return { rosterVersion: value.roster_version, amount: num(value.amount), shares: sharesFrom(value.shares) };
}

function orderFrom(value: unknown): PurchaseOrder | null {
  if (!isRow(value) || typeof value.id !== "string" || !oneOf(value.status, ORDER_STATUSES)) return null;
  return {
    id: value.id,
    reference: str(value.reference) ?? "",
    status: value.status,
    purchaserId: str(value.purchaser_id) ?? "",
    amount: num(value.amount),
    currency: str(value.currency) ?? PRO_PRICE.currency,
    split: value.split === "exact" ? "exact" : "equal",
    createdAt: str(value.created_at) ?? "",
    expiresAt: str(value.expires_at) ?? "",
    cancelReason: str(value.cancel_reason),
    failureReason: str(value.failure_reason),
    reviewReason: str(value.review_reason),
    reviewResolvable: value.review_resolvable === true,
    reviewParticipants: strings(value.review_participants),
    reviewKeepable: value.review_keepable === true,
    replaceable: value.replaceable === true,
    expenseId: str(value.expense_id),
    rosterCurrent: value.roster_current !== false,
    shares: sharesFrom(value.shares),
    attempts: rows(value.attempts).map((a) => ({
      attemptNo: num(a.attempt_no),
      status: str(a.status) ?? "",
      createdAt: str(a.created_at) ?? "",
      completedAt: str(a.completed_at),
    })),
  };
}

/** Reads `pro_purchase_status`'s result. Anything unexpected reads as nothing to show. */
export function purchaseFromStatus(value: unknown): PurchaseStatus {
  if (!isRow(value) || typeof value.pro !== "boolean") return NO_PURCHASE;
  return {
    pro: value.pro,
    checkout: oneOf(value.checkout, CHECKOUT_STATUSES) ? value.checkout : CHECKOUT_UNAVAILABLE,
    order: orderFrom(value.order),
    preview: previewFrom(value.preview),
    history: rows(value.history)
      .map(orderFrom)
      .filter((o): o is PurchaseOrder => o !== null),
  };
}

/**
 * Whether this Member sees the split form: new checkout is on, the Household
 * can check out, and there is no purchase under way, or the one there is
 * can be replaced (stale or expired: anyone may confirm a fresh split).
 */
export function canConfirmSplit(status: PurchaseStatus, newCheckout: boolean): boolean {
  if (!newCheckout || !status.preview) return false;
  return status.order === null || (status.order.status === "initiated" && status.order.replaceable);
}

export type SplitDraft =
  | { ok: true; split: "equal" | "exact"; participants: string[]; amounts: number[] | null; shares: ProShare[] }
  | { ok: false; reason: "short" | "over" | "no_participants"; difference?: number };

/**
 * The Payer's split, ready for `confirm_pro_purchase`: every current Member
 * (`memberIds`, in joining order), equal by default with #28's rounding, or
 * exact paise that must add up to the price.
 */
export function splitDraft(
  input: { split: "equal" | "exact"; amounts: Readonly<Record<string, number>> },
  memberIds: readonly string[],
): SplitDraft {
  const preview = sharePreview(
    { split: input.split, total: PRO_PRICE.amountMinor, participants: [...memberIds], amounts: { ...input.amounts } },
    memberIds.map((id) => ({ id })),
  );
  if (!preview.ok) return preview.reason === "no_participants" ? { ok: false, reason: "no_participants" } : preview;
  return {
    ok: true,
    split: input.split,
    participants: preview.shares.map((s) => s.memberId),
    amounts: input.split === "exact" ? preview.shares.map((s) => s.amount) : null,
    shares: preview.shares,
  };
}

const FAILURE_REASONS: Readonly<Record<string, string>> = {
  payment_failed: "The payment failed. Nothing was charged and anyone can try again.",
  payment_cancelled: "The payment was cancelled. Nothing was charged and anyone can try again.",
  checkout_rejected: "The payment service couldn't start the checkout. Nothing was charged and anyone can try again.",
  checkout_not_sent: "Checkout never opened. Nothing was charged and anyone can try again.",
  refunded: "The payment was returned. Anyone can try again.",
};

const REVIEW_REASONS: Readonly<Record<string, string>> = {
  household_archived: "The Household was archived before the payment was confirmed.",
  purchaser_left: "The Member paying left before the payment was confirmed.",
  member_left: "A Member in the split left before the payment was confirmed.",
  late_success: "A payment went through after the checkout had failed.",
  duplicate_payment: "A second payment was made for the same upgrade.",
  unverifiable_attempt: "We couldn't confirm whether the checkout created a payment.",
  verification_exhausted: "We couldn't confirm the payment's outcome in time.",
};

export type StatusTone = "pending" | "done" | "problem" | "neutral";

const CANCEL_REASONS: Readonly<Record<string, string>> = {
  purchaser_cancelled: "The Member who confirmed it cancelled it before checkout.",
  superseded: "Replaced by a new split before checkout.",
  roster_changed: "The Household's Members changed before checkout, so the split needed agreeing again.",
  expired: "Checkout didn't start within a day of confirming.",
  household_archived: "The Household was archived before checkout.",
  already_pro: "The Household already had Household Pro.",
  not_inr: "The Household's currency isn't INR.",
};

/** One order's status in words, for every Member: pending, failed or complete. */
export function orderStatusText(
  order: PurchaseOrder,
  members: readonly { id: string; name: string }[],
  viewerId: string | null,
): { tone: StatusTone; title: string; detail: string } {
  const purchaser = members.find((m) => m.id === order.purchaserId)?.name ?? "A former Member";
  const mine = viewerId !== null && order.purchaserId === viewerId;
  switch (order.status) {
    case "initiated":
      return {
        tone: "pending",
        title: mine ? "You confirmed the split" : `${purchaser} is upgrading the Household`,
        detail: order.replaceable
          ? !order.rosterCurrent
            ? "The Household's Members changed since the split was agreed, so it can't be used. Any Member can confirm a fresh split below."
            : "Checkout didn't start within a day of confirming, so this split has lapsed. Any Member can confirm a fresh split below."
          : "The split is agreed. Checkout hasn't started yet, so nobody has paid anything.",
      };
    case "pending":
      return {
        tone: "pending",
        title: "Upgrade pending",
        detail: mine
          ? "Your simulated checkout has started. Continue it, or refresh once you've finished. Nobody else can start another purchase meanwhile."
          : `${purchaser}'s simulated checkout has started. Nobody else can start another purchase until it finishes.`,
      };
    case "verified":
      return { tone: "pending", title: "Payment confirmed", detail: "The payment is verified. Household Pro switches on in a moment." };
    case "finalized":
      return { tone: "done", title: "Upgrade complete", detail: `${purchaser} paid ${PRO_PRICE_LABEL}. Household Pro is on for everyone.` };
    case "failed":
      return { tone: "problem", title: "Upgrade failed", detail: FAILURE_REASONS[order.failureReason ?? ""] ?? FAILURE_REASONS.payment_failed };
    case "review_required": {
      const why = REVIEW_REASONS[order.reviewReason ?? ""] ?? "Something about this payment didn't match.";
      const next = !order.reviewResolvable
        ? " It's kept on hold so nobody pays twice, and we'll sort it out by hand."
        : mine
          ? " The payment went through: confirm who shares the cost now to finish the upgrade."
          : ` It's kept on hold until ${purchaser} confirms who shares the cost now.`;
      return { tone: "problem", title: "Upgrade needs review", detail: why + next };
    }
    case "cancelled":
      return { tone: "neutral", title: "Cancelled", detail: CANCEL_REASONS[order.cancelReason ?? ""] ?? "Cancelled before checkout." };
  }
}

export type ConfirmOutcome =
  | { kind: "created" }
  | { kind: "existing" }
  | { kind: "roster_changed"; preview: PurchasePreview }
  | { kind: "unknown" };

/** Reads `confirm_pro_purchase`'s result. */
export function confirmOutcome(value: unknown): ConfirmOutcome {
  if (!isRow(value)) return { kind: "unknown" };
  if (value.status === "created") return { kind: "created" };
  if (value.status === "existing") return { kind: "existing" };
  if (value.status === "roster_changed") {
    const preview = previewFrom(value.preview);
    if (preview) return { kind: "roster_changed", preview };
  }
  return { kind: "unknown" };
}

export const PURCHASE_ERRORS: Readonly<Record<string, string>> = {
  agreement_required: "Confirm that everyone in the Household agreed to this split.",
  invalid_participant: "Everyone who is a Member now must be in the split, once each. Someone may have joined or left: reload and try again.",
  invalid_share: "Each Share must be zero or more.",
  shares_mismatch: `The Shares must add up to ${PRO_PRICE_LABEL}.`,
  already_pro: ALREADY_PRO,
  not_inr: NOT_INR,
  order_not_found: "This purchase no longer exists. Reload the page.",
  not_purchaser: "Only the Member who confirmed this purchase can do that.",
  under_review: UNDER_REVIEW,
  needs_manual_review: "This payment needs a review by hand before the upgrade can finish.",
  not_in_review: "This purchase isn't waiting for review any more. Reload the page.",
  invalid_split: "Choose how to split it.",
  household_archived: HOUSEHOLD_ARCHIVED,
  not_allowed: NOT_ALLOWED,
};

/** A readable reason a purchase action failed. */
export const purchaseActionError = byErrorCode(PURCHASE_ERRORS, SAVE_FAILED);

/** The checkout step's outcome (lib/pro/checkout.ts#BeginOutcome) as the server action returns it. */
export type CheckoutStep =
  | { kind: "redirect"; url: string }
  | { kind: "pending"; detail: "uncertain" | "processing" }
  | { kind: "failed" }
  | { kind: "roster_changed" }
  | { kind: "unavailable"; reason: string }
  | { kind: "status"; status: string }
  | { kind: "error"; code: string };

/** What starting checkout did, in words (nothing for a redirect). */
export function beginOutcomeText(outcome: CheckoutStep): string {
  switch (outcome.kind) {
    case "redirect":
      return "";
    case "pending":
      return outcome.detail === "uncertain"
        ? "We couldn't tell whether the payment service opened your checkout. We'll keep checking and won't start another payment meanwhile."
        : "Your checkout is being set up. Refresh in a moment.";
    case "failed":
      return "The payment service couldn't start the checkout. Nothing was charged; you can confirm the split again to retry.";
    case "roster_changed":
      return "The Household's Members changed since the split was agreed. Confirm a fresh split before checkout.";
    case "unavailable":
      return outcome.reason === "checkout_disabled"
        ? "Simulated checkout isn't switched on yet, so nothing was sent. Your confirmed split is kept for a day."
        : purchaseActionError({ message: outcome.reason });
    case "status":
      return "This purchase has moved on. Refresh to see where it is.";
    case "error":
      return purchaseActionError({ message: outcome.code });
  }
}
