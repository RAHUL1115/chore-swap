/**
 * What the adapter must know about a MockGateway gateway before it may call it.
 *
 * MockGateway templates replace field names, auth, identifiers and statuses,
 * so nothing here is inferred from the real provider's SDK or from the
 * generic MockGateway examples. Every part comes from the configured
 * gateway's own Integration/Schema tabs or from a recorded response. A part
 * that is not yet established is `null`, and the adapter stays disabled
 * (see `readMockGatewayConfig`) until all parts are known and `confirmed`
 * is set after a successful live smoke run (docs/research/mockgateway.md).
 */

/** The adapter's view of a payment, whatever the gateway calls it. */
export type PaymentStatus = "pending" | "authorized" | "paid" | "failed" | "cancelled" | "unknown";

export type AuthScheme =
  /** `Authorization: Basic base64(MOCKGATEWAY_API_KEY:MOCKGATEWAY_API_SECRET)` */
  | { kind: "basic" }
  /** `Authorization: Bearer MOCKGATEWAY_API_KEY` */
  | { kind: "bearer" }
  /** MOCKGATEWAY_API_KEY in the named request header. */
  | { kind: "header"; name: string }
  /** MOCKGATEWAY_API_KEY in the named query parameter. */
  | { kind: "query"; name: string };

/** Dotted paths into a JSON body, for example `"payment_id"` or `"data.id"`. */
export type FieldPath = string;

export type GatewayContract = {
  /** Set only after the live smoke script passed against this contract. */
  confirmed: boolean;
  auth: AuthScheme | null;
  /** How the gateway counts money: "minor" = paise, "major" = rupees. */
  amountUnit: "minor" | "major" | null;
  init: {
    amountField: FieldPath;
    currencyField: FieldPath;
    /** Where our order reference goes, if the gateway accepts one. */
    referenceField: FieldPath | null;
    /** Header that makes init idempotent, if the gateway has one configured. */
    idempotencyHeader: string | null;
    paymentIdPath: FieldPath;
    checkoutUrlPath: FieldPath;
  } | null;
  verify: {
    paymentIdPath: FieldPath;
    statusPath: FieldPath;
    amountPath: FieldPath;
    currencyPath: FieldPath;
    referencePath: FieldPath | null;
  } | null;
  /** Gateway status value → adapter status. Anything unlisted is "unknown". */
  statuses: Readonly<Record<string, PaymentStatus>> | null;
  /** Origins a checkout URL may point at; anything else is refused. */
  checkoutOrigins: readonly string[] | null;
  webhook: {
    /**
     * Header carrying MOCKGATEWAY_WEBHOOK_SECRET. We choose it: it is set as a
     * custom header on the webhook in the MockGateway dashboard.
     */
    secretHeader: string;
    /** Event identity across retries; sent with Advanced failure testing only. */
    eventIdHeader: string;
    /** Where an event names its payment, once a real payload is recorded. */
    paymentIdPath: FieldPath | null;
  };
};

/**
 * The configured `razorpay-rtnzio` gateway (a Razorpay payment-link template),
 * from authenticated probes on 20 Dec 2026 (docs/research/mockgateway.md):
 * - Basic auth; amounts in paise; init returns a `payment_link` (`plink_…`)
 *   with its checkout page in `short_url`.
 * - `reference_id`, `receipt` and `callback_url` in the request are ignored,
 *   but `notes` are stored and echoed, so our order reference rides in notes.
 * - Statuses seen: `created` (unpaid), `captured` (paid through the checkout
 *   page), `failed` (failure scenario). `authorized` is the template's
 *   authorize-only state and never unlocks. Anything else is "unknown" and
 *   goes to review. `amount_paid` is unreliable (it shows the full amount on
 *   unpaid links), so only `amount` is read.
 * - No idempotency header is configured, so a timed-out init stays
 *   "uncertain" and is reconciled through verify or manual review.
 * - Webhook payloads are not recorded yet: an event only triggers a
 *   server-side verify of open attempts.
 * Smoke-checked live (init, verify of a captured and a failed link).
 */
export const CONFIGURED_CONTRACT: GatewayContract = {
  confirmed: true,
  auth: { kind: "basic" },
  amountUnit: "minor",
  init: {
    amountField: "amount",
    currencyField: "currency",
    referenceField: "notes.order_ref",
    idempotencyHeader: null,
    paymentIdPath: "id",
    checkoutUrlPath: "short_url",
  },
  verify: {
    paymentIdPath: "id",
    statusPath: "status",
    amountPath: "amount",
    currencyPath: "currency",
    referencePath: "notes.order_ref",
  },
  statuses: {
    created: "pending",
    authorized: "authorized",
    captured: "paid",
    failed: "failed",
  },
  checkoutOrigins: ["https://mockgateway.com"],
  webhook: {
    secretHeader: "x-chore-swap-webhook-secret",
    eventIdHeader: "x-mockgateway-event-id",
    paymentIdPath: null,
  },
};

/** The parts of a contract that are still unknown. */
export function missingContractParts(contract: GatewayContract): string[] {
  const parts = ["auth", "amountUnit", "init", "verify", "statuses", "checkoutOrigins"] as const;
  return parts.filter((part) => contract[part] === null);
}
