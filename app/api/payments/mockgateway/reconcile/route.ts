import { createHash, timingSafeEqual } from "node:crypto";
import { reconcile } from "@/lib/pro/checkout";
import { checkoutDepsOrNull } from "@/lib/pro/checkout-server";
import { cronSecret } from "@/lib/pro/checkout-switch";

/**
 * GET /api/payments/mockgateway/reconcile: the scheduled check for purchases
 * whose notification never came (e.g. Vercel Cron with
 * `Authorization: Bearer <CRON_SECRET>`). Shut (404) without a CRON_SECRET of
 * 32+ characters; 401 for a wrong token. Runs whether or not new checkout is
 * switched on. Responds and logs aggregate counts only.
 */
export async function GET(request: Request) {
  // Read the request first: it keeps the route out of prerendering, so the
  // secret is checked at request time.
  const presented = request.headers.get("authorization") ?? "";
  const secret = cronSecret(process.env);
  if (!secret) return new Response(null, { status: 404 });
  if (!sameToken(presented, `Bearer ${secret}`)) return new Response(null, { status: 401 });

  const deps = checkoutDepsOrNull();
  if (!deps) return new Response(null, { status: 503 });
  const run = await reconcile(deps);
  console.info("pro_checkout_reconcile", JSON.stringify({ checked: run.checked, finalized: run.finalized, events: run.events, metrics: run.metrics }));
  return Response.json(
    { checked: run.checked, finalized: run.finalized, events: run.events, metrics: run.metrics },
    { headers: { "cache-control": "no-store" } },
  );
}

function sameToken(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}
