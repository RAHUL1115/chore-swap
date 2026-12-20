import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The trusted database client for payment code with no user session: the
 * MockGateway webhook, the scheduled reconcile, and the checkout steps that
 * record what the gateway answered. It holds the secret key, which bypasses
 * row-level security, so it is the ONE app file allowed to read it
 * (tests/env.test.ts). Use it only through lib/pro/checkout-server.ts (the
 * gateway-facing database functions, which nobody else may execute) and
 * lib/pro/events-server.ts (aggregate monitoring counts).
 * Never pass it to a component or return anything it reads unfiltered.
 */
export function paymentsDb(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Payments database is not configured");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
