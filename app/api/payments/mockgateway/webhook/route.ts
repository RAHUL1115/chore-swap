import { handleWebhook } from "@/lib/pro/checkout";
import { checkoutDepsOrNull } from "@/lib/pro/checkout-server";

/**
 * POST /api/payments/mockgateway/webhook: MockGateway payment notifications.
 * Answers 503 unless the adapter is enabled and a webhook secret is
 * configured; 401 without the right secret header. An authenticated event is stored
 * before the 200, deduplicated, and only prompts a server-side verification.
 * Nothing from the payload or the secret is logged.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const deps = checkoutDepsOrNull();
  if (!deps) return Response.json({ ok: false, error: "not_configured" }, { status: 503, headers: { "cache-control": "no-store" } });
  const result = await handleWebhook(deps, request.headers, rawBody);
  return Response.json(result.body, { status: result.status, headers: { "cache-control": "no-store" } });
}
