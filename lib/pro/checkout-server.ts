import "server-only";
import { mockGatewayConfig } from "@/lib/payments/mockgateway";
import { paymentsDb } from "@/lib/payments/admin-db";
import type { CheckoutDeps } from "./checkout";
import { newCheckoutEnabled } from "./checkout-switch";

/** The checkout lifecycle's dependencies for this request: the trusted database client, the adapter and the switch. */
export function checkoutDeps(): CheckoutDeps {
  const gateway = mockGatewayConfig();
  return { db: paymentsDb(), gateway, newCheckout: newCheckoutEnabled(process.env, gateway) };
}

/**
 * checkoutDeps(), or null when the payments database isn't configured (its
 * server key is missing). Routes answer 503 instead of crashing.
 */
export function checkoutDepsOrNull(): CheckoutDeps | null {
  try {
    return checkoutDeps();
  } catch {
    return null;
  }
}

/** Whether new checkouts may start (shown on the offer page). */
export function isNewCheckoutEnabled(): boolean {
  return newCheckoutEnabled(process.env, mockGatewayConfig());
}
