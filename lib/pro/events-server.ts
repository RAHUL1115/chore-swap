import "server-only";
import { after } from "next/server";
import { paymentsDb } from "@/lib/payments/admin-db";

/** The aggregate events counted for rollout monitoring (public.pro_event_counts). */
export type ProEvent = "offer_view" | "report_view" | "csv_export";

/**
 * Counts one event for monitoring, after the response is sent: a per-day
 * total with no Household, Member, Account or payment attached
 * (record_pro_event, secret-key only). Demo households aren't counted. Call it
 * only after the request was checked (the caller can see the Household).
 * Best effort: a failure never affects the request.
 */
export function countProEvent(event: ProEvent, { demo }: { demo: boolean }): void {
  if (demo) return;
  after(async () => {
    try {
      await paymentsDb().rpc("record_pro_event", { p_event: event });
    } catch {
      // Monitoring only.
    }
  });
}
