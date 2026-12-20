import type { MockGatewayConfig } from "@/lib/payments/mockgateway/config";

/**
 * The "new checkout" switch: whether a Member may start a new Household Pro
 * checkout. On only when PRO_CHECKOUT_ENABLED is exactly "true" AND the
 * MockGateway adapter is enabled (its contract confirmed). It never affects
 * reconciliation of purchases already under way or Pro already held.
 */
export function newCheckoutEnabled(env: Partial<Record<string, string | undefined>>, gateway: MockGatewayConfig): boolean {
  return env.PRO_CHECKOUT_ENABLED === "true" && gateway.status === "enabled";
}

/** The scheduled reconcile's bearer token: at least 32 characters, else the route stays shut. */
export function cronSecret(env: Partial<Record<string, string | undefined>>): string | null {
  const secret = env.CRON_SECRET?.trim() ?? "";
  return secret.length >= 32 ? secret : null;
}
