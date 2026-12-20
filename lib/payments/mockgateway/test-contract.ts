import type { GatewayContract } from "./contract";

/**
 * A CONTROLLED contract for adapter tests, shaped like MockGateway's publicly
 * documented default (no response template): init → {payment_url, payment_id},
 * verify → {payment_id, status, amount, currency, created_at}.
 * https://mockgateway.com/docs/gateways/init-and-verify-endpoints
 *
 * It exercises the adapter's mechanics only. It is NOT the configured
 * gateway's contract, and the status names other than "pending" are ours.
 */
export const DOCUMENTED_DEFAULT_CONTRACT: GatewayContract = {
  confirmed: true,
  auth: { kind: "bearer" },
  amountUnit: "minor",
  init: {
    amountField: "amount",
    currencyField: "currency",
    referenceField: "reference",
    idempotencyHeader: "idempotency-key",
    paymentIdPath: "payment_id",
    checkoutUrlPath: "payment_url",
  },
  verify: {
    paymentIdPath: "payment_id",
    statusPath: "status",
    amountPath: "amount",
    currencyPath: "currency",
    referencePath: null,
  },
  statuses: {
    pending: "pending",
    authorized: "authorized",
    captured: "paid",
    failed: "failed",
    cancelled: "cancelled",
  },
  checkoutOrigins: ["https://mockgateway.com"],
  webhook: {
    secretHeader: "x-chore-swap-webhook-secret",
    eventIdHeader: "x-mockgateway-event-id",
    paymentIdPath: "payment_id",
  },
};
