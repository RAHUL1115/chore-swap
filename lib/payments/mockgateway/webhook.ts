import { createHash, timingSafeEqual } from "node:crypto";
import { stringAt } from "./client";
import type { MockGatewayConfig } from "./config";

export type WebhookAuthentication =
  /** Webhooks are off: answer without processing; reconciliation relies on verify. */
  | { kind: "disabled"; reasons: string[] }
  | { kind: "rejected"; reason: "missing_credential" | "duplicate_credential" | "wrong_credential" }
  | {
      kind: "authenticated";
      /** Unique per event: store it durably before acknowledging, and ignore repeats. */
      dedupeKey: string;
      eventId: string | null;
      deliveryId: string | null;
      /**
       * Which payment the event claims to be about. Only a hint: never trust
       * the payload's status or amount; re-verify with the gateway, and only
       * for a payment already linked to one of our orders.
       */
      paymentIdHint: string | null;
    };

/**
 * Authenticate a webhook delivery. MockGateway sends a static custom header
 * configured on the webhook in its dashboard (no payload signature), so this
 * compares that header with MOCKGATEWAY_WEBHOOK_SECRET in constant time. It
 * proves the sender knows the secret; it does not protect against replay,
 * which `dedupeKey` and re-verification handle. Pass the raw body unparsed.
 */
export function authenticateWebhook(config: MockGatewayConfig, headers: Headers, rawBody: string): WebhookAuthentication {
  if (config.status !== "enabled") return { kind: "disabled", reasons: config.reasons };
  if (config.webhooks.status !== "enabled") return { kind: "disabled", reasons: [`webhook_${config.webhooks.reason}`] };

  const { webhook } = config.contract;
  const presented = headers.get(webhook.secretHeader);
  if (!presented) return { kind: "rejected", reason: "missing_credential" };
  // Repeated headers arrive joined by commas; the secret itself never contains one.
  if (presented.includes(",")) return { kind: "rejected", reason: "duplicate_credential" };
  if (!sameSecret(presented, config.webhooks.secret)) return { kind: "rejected", reason: "wrong_credential" };

  const eventId = headers.get(webhook.eventIdHeader)?.trim() || null;
  return {
    kind: "authenticated",
    dedupeKey: eventId ? `event:${eventId}` : `body:${sha256(rawBody)}`,
    eventId,
    deliveryId: headers.get("x-mockgateway-delivery-id")?.trim() || null,
    paymentIdHint: webhook.paymentIdPath ? stringAt(parseJson(rawBody), webhook.paymentIdPath) : null,
  };
}

function sameSecret(presented: string, secret: string): boolean {
  // Compare digests so neither the length nor the content leaks through timing.
  return timingSafeEqual(createHash("sha256").update(presented).digest(), createHash("sha256").update(secret).digest());
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
