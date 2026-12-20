import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { readMockGatewayConfig } from "./config";
import { CONFIGURED_CONTRACT } from "./contract";
import { DOCUMENTED_DEFAULT_CONTRACT } from "./test-contract";
import { authenticateWebhook } from "./webhook";

const SECRET = "placeholder-webhook-secret-0123456789abcdef";
const ENV = {
  MOCKGATEWAY_ENABLED: "true",
  MOCKGATEWAY_BASE_URL: "https://mockgateway.com",
  MOCKGATEWAY_SLUG: "razorpay-rtnzio",
  MOCKGATEWAY_API_KEY: "test_key_placeholder",
  MOCKGATEWAY_WEBHOOK_SECRET: SECRET,
};
const config = readMockGatewayConfig(ENV, DOCUMENTED_DEFAULT_CONTRACT);
const RAW = '{"payment_id":"pay_1","status":"captured"}';

const headers = (extra: Record<string, string> = {}) =>
  new Headers({ "content-type": "application/json", "x-chore-swap-webhook-secret": SECRET, ...extra });

describe("authenticateWebhook", () => {
  it("is disabled without a webhook secret, so reconciliation relies on verify", () => {
    const noSecret = readMockGatewayConfig({ ...ENV, MOCKGATEWAY_WEBHOOK_SECRET: "" }, DOCUMENTED_DEFAULT_CONTRACT);
    expect(authenticateWebhook(noSecret, headers(), RAW)).toEqual({ kind: "disabled", reasons: ["webhook_secret_missing"] });
  });

  it("is disabled while the adapter is disabled", () => {
    const off = readMockGatewayConfig(ENV, CONFIGURED_CONTRACT);
    expect(authenticateWebhook(off, headers(), RAW).kind).toBe("disabled");
  });

  it("accepts the shared secret and hints at the payment, deduplicating by event id", () => {
    expect(authenticateWebhook(config, headers({ "x-mockgateway-event-id": "evt_1", "x-mockgateway-delivery-id": "dlv_9" }), RAW)).toEqual({
      kind: "authenticated",
      dedupeKey: "event:evt_1",
      eventId: "evt_1",
      deliveryId: "dlv_9",
      paymentIdHint: "pay_1",
    });
  });

  it("deduplicates by a hash of the raw body when no event id is sent", () => {
    const result = authenticateWebhook(config, headers(), RAW);
    const hash = createHash("sha256").update(RAW).digest("hex");
    expect(result).toMatchObject({ kind: "authenticated", dedupeKey: `body:${hash}`, eventId: null, deliveryId: null });
  });

  it("still authenticates a body it cannot read, with no payment hint", () => {
    expect(authenticateWebhook(config, headers(), "not json")).toMatchObject({ kind: "authenticated", paymentIdHint: null });
  });

  it.each([
    ["a missing secret", headers({ "x-chore-swap-webhook-secret": "" }), "missing_credential"],
    ["a wrong secret", headers({ "x-chore-swap-webhook-secret": `${SECRET}x` }), "wrong_credential"],
    ["a duplicated secret header", (() => { const h = headers(); h.append("x-chore-swap-webhook-secret", SECRET); return h; })(), "duplicate_credential"],
  ])("rejects %s", (_, h, reason) => {
    expect(authenticateWebhook(config, h, RAW)).toEqual({ kind: "rejected", reason });
  });
});
