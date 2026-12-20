import { handleWebhook } from "@/lib/pro/checkout";
import { checkoutDeps } from "@/lib/pro/checkout-server";

/**
 * POST /api/payments/mockgateway/webhook: MockGateway payment notifications.
 * Answers 503 unless the adapter is enabled and a webhook secret is
 * configured; 401 without the right secret header. An authenticated event is stored
 * before the 200, deduplicated, and only prompts a server-side verification.
 * Nothing from the payload or the secret is logged.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const result = await handleWebhook(checkoutDeps(), request.headers, rawBody);
  return Response.json(result.body, { status: result.status, headers: { "cache-control": "no-store" } });
}
