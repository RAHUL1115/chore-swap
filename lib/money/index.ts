import { byErrorCode, HOUSEHOLD_ARCHIVED, INVALID_TODAY, NOT_ALLOWED, PRO_REQUIRED, SAVE_FAILED } from "@/lib/errors/codes";
import { equalSplit } from "@/lib/rules";

/**
 * Shared expenses on screen: currencies, amounts typed and shown, the Share
 * preview and the database's error codes. Amounts are integer minor units
 * throughout (docs/specs/01-database-design.md, "Spec 4 decisions: shared expenses").
 */

/** Mirrors the database's `currencies` table. */
export const CURRENCIES = {
  INR: { symbol: "₹", digits: 2, name: "Indian rupee" },
  USD: { symbol: "$", digits: 2, name: "US dollar" },
  EUR: { symbol: "€", digits: 2, name: "Euro" },
  GBP: { symbol: "£", digits: 2, name: "Pound sterling" },
  AUD: { symbol: "A$", digits: 2, name: "Australian dollar" },
  CAD: { symbol: "C$", digits: 2, name: "Canadian dollar" },
  SGD: { symbol: "S$", digits: 2, name: "Singapore dollar" },
  AED: { symbol: "AED ", digits: 2, name: "UAE dirham" },
  JPY: { symbol: "¥", digits: 0, name: "Japanese yen" },
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;

export function isCurrency(code: string): code is CurrencyCode {
  return Object.hasOwn(CURRENCIES, code);
}

function currency(code: string) {
  return isCurrency(code) ? CURRENCIES[code] : { symbol: `${code} `, digits: 2, name: code };
}

/** "₹1,234.50" from 123450 minor units. Same as the database's `private.money_label`. */
export function formatMoney(minor: number, code: string): string {
  const { symbol, digits } = currency(code);
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const scale = 10 ** digits;
  const whole = Math.floor(abs / scale).toLocaleString("en-US");
  const fraction = digits ? `.${String(abs % scale).padStart(digits, "0")}` : "";
  return `${sign}${symbol}${whole}${fraction}`;
}

/** The amount for an input box: "33.34", never a symbol or separators. */
export function amountInput(minor: number, code: string): string {
  const { digits } = currency(code);
  return digits ? (minor / 10 ** digits).toFixed(digits) : String(minor);
}

/**
 * A typed amount in minor units, or null when it isn't one: no more decimals
 * than the currency has, no sign, commas allowed as thousands separators.
 * Zero only with `allowZero` (an exact Share may be zero; a total may not).
 */
export function parseAmount(text: string, code: string, { allowZero = false } = {}): number | null {
  const { digits } = currency(code);
  const clean = text.trim().replaceAll(",", "");
  const pattern = digits ? new RegExp(`^(\\d{1,10})(?:\\.(\\d{1,${digits}}))?$`) : /^(\d{1,12})$/;
  const match = pattern.exec(clean);
  if (!match) return null;
  const minor = Number(match[1]) * 10 ** digits + Number((match[2] ?? "").padEnd(digits, "0") || 0);
  if (minor === 0 && !allowZero) return null;
  return minor;
}

export const CATEGORIES = [
  { value: "groceries", label: "Groceries" },
  { value: "rent", label: "Rent" },
  { value: "utilities", label: "Utilities" },
  { value: "household", label: "Household supplies" },
  { value: "food", label: "Food and drink" },
  { value: "transport", label: "Transport" },
  { value: "other", label: "Other" },
] as const;

export type Category = (typeof CATEGORIES)[number]["value"];

export function categoryLabel(value: string): string {
  return CATEGORIES.find((c) => c.value === value)?.label ?? value;
}

export type Split = "equal" | "exact";

export interface ShareInput {
  split: Split;
  /** Minor units. */
  total: number;
  /** Member ids, in any order. */
  participants: string[];
  /** Exact split: each participant's amount in minor units. */
  amounts?: Record<string, number>;
}

export type SharePreview =
  | { ok: true; shares: { memberId: string; amount: number }[]; remainder: number }
  | { ok: false; reason: "no_participants" }
  | { ok: false; reason: "short" | "over"; difference: number };

/**
 * The Shares the database will store, in joining order (the order of
 * `members`). Equal: `remainder` is how many minor units went one each to the
 * first participants. Exact: the gap to the total when they don't add up.
 */
export function sharePreview(input: ShareInput, members: readonly { id: string }[]): SharePreview {
  const chosen = new Set(input.participants);
  const ordered = members.filter((m) => chosen.has(m.id)).map((m) => m.id);
  if (ordered.length === 0) return { ok: false, reason: "no_participants" };
  if (input.split === "equal") {
    const amounts = equalSplit(input.total, ordered.length);
    return {
      ok: true,
      shares: ordered.map((memberId, i) => ({ memberId, amount: amounts[i] })),
      remainder: input.total % ordered.length,
    };
  }
  const shares = ordered.map((memberId) => ({ memberId, amount: input.amounts?.[memberId] ?? 0 }));
  const sum = shares.reduce((a, s) => a + s.amount, 0);
  if (sum < input.total) return { ok: false, reason: "short", difference: input.total - sum };
  if (sum > input.total) return { ok: false, reason: "over", difference: sum - input.total };
  return { ok: true, shares, remainder: 0 };
}

/** The fixed codes the expense functions raise. */
const EXPENSE_ERRORS: Record<string, string> = {
  invalid_amount: "Enter an amount above zero.",
  invalid_category: "Pick a category.",
  invalid_description: "Describe the expense in up to 80 characters.",
  invalid_date: "Pick the date you paid, today or earlier.",
  invalid_today: INVALID_TODAY,
  invalid_split: "Choose how to split it.",
  invalid_participant: "Pick current Members only, each once. Someone may have left: reload and try again.",
  invalid_share: "Each Share must be zero or more.",
  shares_mismatch: "The Shares must add up to the total.",
  not_a_reduction:
    "After leaving, you can only lower Shares of people you still have open items with: never raise one, add anyone or change your own.",
  invalid_currency: "Pick a currency from the list.",
  currency_locked: "The currency can't change once the first expense is recorded.",
  purchase_in_progress: "The currency can't change while a Household Pro payment is under way or being reviewed.",
  currency_changed: "The Household's currency changed while you were entering this. Check the amount and save again.",
  former_share_raised: "Someone who has left can keep their Share or have it lowered, never raised.",
  not_payer: "Only the Payer can change this expense.",
  expense_not_found: "This expense no longer exists.",
  expense_reversed: "This expense has been reversed, so it can't change.",
  stale_expense: "This expense changed since you opened it. Check the latest version and try again.",
  reason_required: "Say why, in up to 200 characters.",
  proposal_not_found: "This request is no longer there for you.",
  household_archived: HOUSEHOLD_ARCHIVED,
  not_allowed: NOT_ALLOWED,
};

/** A readable reason an expense action failed. */
export const expenseActionError = byErrorCode(EXPENSE_ERRORS, SAVE_FAILED);

/** The fixed codes the repayment and Dispute functions raise. */
const SETTLEMENT_ERRORS: Record<string, string> = {
  invalid_amount: "Enter an amount above zero.",
  invalid_recipient: "Pick another Member of this Household.",
  invalid_note: "Keep the note to 200 characters.",
  exceeds_balance:
    "That's more than you owe them now, counting repayments still waiting for confirmation. Disputed expenses don't count.",
  duplicate_repayment: "You've already recorded a repayment of that amount to them. Wait for them to confirm it.",
  repayment_not_found: "This repayment no longer exists.",
  not_recipient: "Only the Member who received the money can confirm or reject it.",
  not_payer: "Only the Member concerned can do this.",
  reminded_recently: "You've already sent a reminder today. Try again tomorrow.",
  expense_not_found: "This expense no longer exists.",
  expense_reversed: "This expense has been reversed, so there's nothing to dispute.",
  not_participant: "Only a Member with a Share in this expense, other than its Payer, can dispute it.",
  already_disputed: "You've already disputed this expense.",
  reason_required: "Say why, in up to 200 characters.",
  response_required: "Write a response, in up to 200 characters.",
  dispute_not_found: "This Dispute no longer exists.",
  dispute_closed: "This Dispute is already closed.",
  not_disputer: "Only the Member who opened the Dispute can close it.",
  suggestion_changed: "Balances changed since this suggestion was worked out. Check the new suggestion and try again.",
  invalid_legs: "This suggestion doesn't add up any more. Check the new suggestion and try again.",
  part_of_simplified_repayment:
    "This is part of a simplified repayment. It is confirmed, rejected or withdrawn as a whole, from Simplified repayments.",
  pro_required: PRO_REQUIRED,
  household_archived: HOUSEHOLD_ARCHIVED,
  not_allowed: NOT_ALLOWED,
};

/** A readable reason a repayment or Dispute action failed. */
export const settlementActionError = byErrorCode(SETTLEMENT_ERRORS, SAVE_FAILED);
