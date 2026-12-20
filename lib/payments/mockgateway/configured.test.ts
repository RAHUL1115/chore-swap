import { describe, expect, it } from "vitest";
import { checkVerifiedPayment, initPayment, verifyPayment } from "./client";
import { readMockGatewayConfig, type EnabledConfig } from "./config";
import { CONFIGURED_CONTRACT } from "./contract";
import { jsonResponse } from "./fixtures";

// Placeholder values only: never real credentials.
const ENV = {
  MOCKGATEWAY_ENABLED: "true",
  MOCKGATEWAY_BASE_URL: "https://mockgateway.com",
  MOCKGATEWAY_SLUG: "razorpay-rtnzio",
  MOCKGATEWAY_API_KEY: "test_key_placeholder",
  MOCKGATEWAY_API_SECRET: "test_secret_placeholder",
};

const config = (() => {
  const c = readMockGatewayConfig(ENV, CONFIGURED_CONTRACT);
  if (c.status !== "enabled") throw new Error(c.reasons.join());
  return c as EnabledConfig;
})();

/** Redacted copy of a recorded `razorpay-rtnzio` payment link (20 Dec 2026). */
const LINK = {
  id: "plink_qWn5HdWxt0eLP6",
  entity: "payment_link",
  status: "created",
  amount: 30000,
  amount_paid: 30000,
  currency: "INR",
  reference_id: "order_wpcS53gd2511uu",
  short_url: "https://mockgateway.com/pg/pay/5288d90a-3a44-4162-bc10-7ffc8615b6a9",
  notes: { order_ref: "PRO-abc" },
  callback_url: null,
  payments: null,
};

function respond(body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return jsonResponse(200, body);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const EXPECTED = { paymentId: LINK.id, amountMinor: 30000, currency: "INR", reference: "PRO-abc" };

describe("configured razorpay-rtnzio contract", () => {
  it("sends paise, INR and our reference in notes with Basic auth, and reads the payment link", async () => {
    const { fetch, calls } = respond(LINK);
    const result = await initPayment(config, { reference: "PRO-abc", amountMinor: 30000, currency: "INR", idempotencyKey: "k" }, { fetch });
    expect(result).toMatchObject({ kind: "created", paymentId: LINK.id, checkoutUrl: LINK.short_url });
    const sent = JSON.parse(String(calls[0].init?.body));
    expect(sent).toEqual({ amount: 30000, currency: "INR", notes: { order_ref: "PRO-abc" } });
    expect(new Headers(calls[0].init?.headers).get("authorization")).toMatch(/^Basic /);
  });

  it.each([
    ["created", "pending"],
    ["authorized", "pending"],
    ["captured", "paid"],
    ["failed", "failed"],
    ["expired", "pending"],
  ])("maps status %s to verdict %s", async (status, verdict) => {
    const { fetch } = respond({ ...LINK, status });
    const observed = await verifyPayment(config, LINK.id, { fetch });
    expect(observed.kind).toBe("observed");
    if (observed.kind !== "observed") return;
    expect(checkVerifiedPayment(observed, EXPECTED).verdict).toBe(verdict);
  });

  it("never treats amount_paid on an unpaid link as payment", async () => {
    const { fetch } = respond({ ...LINK, status: "created", amount_paid: 30000 });
    const observed = await verifyPayment(config, LINK.id, { fetch });
    expect(observed.kind === "observed" && checkVerifiedPayment(observed, EXPECTED).verdict).toBe("pending");
  });

  it("never accepts a captured link that doesn't name our order", async () => {
    for (const notes of [{}, { order_ref: "" }, { order_ref: 42 }, null]) {
      const { fetch } = respond({ ...LINK, status: "captured", notes });
      expect((await verifyPayment(config, LINK.id, { fetch })).kind).toBe("invalid_response");
    }
  });

  it("flags a captured link for another order or amount as a mismatch", async () => {
    const { fetch } = respond({ ...LINK, status: "captured", amount: 100, notes: { order_ref: "PRO-other" } });
    const observed = await verifyPayment(config, LINK.id, { fetch });
    expect(observed.kind === "observed" && checkVerifiedPayment(observed, EXPECTED)).toEqual({
      verdict: "mismatch",
      fields: ["amount", "reference"],
    });
  });
});
