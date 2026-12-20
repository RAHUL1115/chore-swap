import { byErrorCode, HOUSEHOLD_ARCHIVED, NOT_ALLOWED, PRO_REQUIRED, SAVE_FAILED } from "@/lib/errors/codes";
import { oneOf } from "@/lib/json";
import { formatMoney } from "@/lib/money";

/**
 * Household Pro on screen: the offer's terms, the Free/Pro comparison, the
 * Household's status as the database reports it, and why checkout can or
 * can't start. The database decides access (private.act_as_pro,
 * private.require_pro_reader); nothing here unlocks anything
 * (docs/specs/01-database-design.md, "Spec 5 decisions: Household Pro entitlement").
 */

/** The one-time price, in INR minor units (paise). */
export const PRO_PRICE = { currency: "INR", amountMinor: 30000 } as const;
/** "₹300": a whole-rupee price drops the paise. */
export const PRO_PRICE_LABEL = formatMoney(PRO_PRICE.amountMinor, PRO_PRICE.currency).replace(/\.00$/, "");

/**
 * Whether checkout may start, as `private.pro_checkout_status` decides it.
 * "unavailable" is the app's own: a status it couldn't read.
 */
export type CheckoutAvailability = "available" | "already_pro" | "demo" | "archived" | "under_review" | "not_inr" | "unavailable";

/** The statuses the database reports. */
export const CHECKOUT_STATUSES = ["available", "already_pro", "demo", "archived", "under_review", "not_inr"] as const satisfies readonly CheckoutAvailability[];
/** A status the app couldn't read. */
export const CHECKOUT_UNAVAILABLE = "unavailable" satisfies CheckoutAvailability;

/** Checkout refused: the Household already has Household Pro. */
export const ALREADY_PRO = "This Household already has Household Pro.";
/** Checkout refused: an open payment issue blocks new purchases. */
export const UNDER_REVIEW = "A payment for this Household is being reviewed, so nobody can start another purchase until it is sorted out.";
/** Checkout refused: the Household's money isn't in INR. */
export const NOT_INR = "Checkout is only available for Households that keep their money in INR.";

export interface HouseholdPro {
  /** Pro features are open in this Household (always true in a Demo household). */
  pro: boolean;
  /** When a real Household got Pro; null without it, and in a Demo household. */
  grantedAt: string | null;
  checkout: CheckoutAvailability;
}

export const NO_PRO: HouseholdPro = { pro: false, grantedAt: null, checkout: "unavailable" };

/** Reads `household_pro_status`'s result. Anything unexpected counts as no Pro and no checkout. */
export function householdProFromStatus(value: unknown): HouseholdPro {
  if (typeof value !== "object" || value === null) return NO_PRO;
  const { pro, granted_at, checkout } = value as Record<string, unknown>;
  if (typeof pro !== "boolean" || !oneOf(checkout, CHECKOUT_STATUSES)) return NO_PRO;
  return { pro, grantedAt: typeof granted_at === "string" ? granted_at : null, checkout };
}

/** What the offer promises, shown before anyone leaves the app. */
export const PRO_TERMS: readonly string[] = [
  `${PRO_PRICE_LABEL} once. No subscription and no renewal.`,
  "Permanent access for the whole Household to the features below, including their future updates.",
  "Services priced separately in future aren't part of this purchase.",
  "No limits on Members or Chores, with or without Pro.",
  "Every current Member keeps access, and so does anyone who joins later. It stays with the Household if the Member who paid leaves.",
  "Checkout is a simulation: no real money changes hands.",
];

export interface PlanFeature {
  feature: string;
  free: boolean;
  pro: boolean;
}

/** The side-by-side comparison. Everyday coordination stays free. */
export const PLAN_COMPARISON: readonly PlanFeature[] = [
  { feature: "Unlimited Members and Chores", free: true, pro: true },
  { feature: "Swaps, cover and unavailability", free: true, pro: true },
  { feature: "Weekly Schedules with round-robin Rotation", free: true, pro: true },
  { feature: "Shared expenses, balances, Disputes and repayments", free: true, pro: true },
  { feature: "Weekly goal and celebrations", free: true, pro: true },
  { feature: "Custom Schedules: chosen weekdays, every few weeks", free: false, pro: true },
  { feature: "Rotation groups of selected Members", free: false, pro: true },
  { feature: "Skip one occurrence or pause a Schedule", free: false, pro: true },
  { feature: "Monthly spending, contribution and category reports", free: false, pro: true },
  { feature: "CSV export", free: false, pro: true },
  { feature: "Simplified repayment suggestions", free: false, pro: true },
  { feature: "Custom goal targets, badges and Household rewards", free: false, pro: true },
];

export interface CheckoutNotice {
  canCheckout: boolean;
  message: string;
}

/**
 * Why checkout can or can't start for this Household, in words. `newCheckout`
 * is the server's "new checkout" switch (lib/pro/checkout-switch.ts); while it
 * is off an otherwise eligible Household sees checkout as unavailable.
 */
export function checkoutNotice(
  checkout: CheckoutAvailability,
  { householdName, currency, newCheckout = true }: { householdName: string; currency: string; newCheckout?: boolean },
): CheckoutNotice {
  switch (checkout) {
    case "available":
      if (!newCheckout) {
        return {
          canCheckout: false,
          message: `Simulated checkout isn't available yet. ${householdName} can upgrade for ${PRO_PRICE_LABEL}, once, as soon as it is switched on.`,
        };
      }
      return {
        canCheckout: true,
        message: `Upgrade ${householdName} for ${PRO_PRICE_LABEL}, once. Checkout is simulated, so no real money moves.`,
      };
    case "already_pro":
      return { canCheckout: false, message: `${householdName} already has Household Pro. Nobody needs to buy it again.` };
    case "demo":
      return {
        canCheckout: false,
        message:
          "Demo households try every Pro feature and can't be upgraded. Practise the checkout below instead: nothing is paid and no payment service is contacted.",
      };
    case "archived":
      return { canCheckout: false, message: `${householdName} is archived. Restore it before upgrading.` };
    case "under_review":
      return { canCheckout: false, message: UNDER_REVIEW };
    case "not_inr":
      return {
        canCheckout: false,
        message: `${NOT_INR} ${householdName} uses ${currency}, and we won't convert its records to make checkout possible.`,
      };
    case "unavailable":
      return { canCheckout: false, message: "We couldn't check whether this Household can upgrade. Reload the page to try again." };
  }
}

const PRO_ERRORS: Readonly<Record<string, string>> = {
  pro_required: PRO_REQUIRED,
  household_archived: HOUSEHOLD_ARCHIVED,
  not_allowed: NOT_ALLOWED,
};

/** The message for a paid action the database refused. */
export const proActionError = byErrorCode(PRO_ERRORS, SAVE_FAILED);
