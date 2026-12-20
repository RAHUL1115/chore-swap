import { describe, expect, it } from "vitest";
import { readMockGatewayConfig, type EnabledConfig } from "./config";
import { CONFIGURED_CONTRACT, type GatewayContract } from "./contract";
import { jsonResponse, replay } from "./fixtures";
import { checkVerifiedPayment, verifyPayment, type PaymentObservation } from "./client";
import { DOCUMENTED_DEFAULT_CONTRACT } from "./test-contract";

const ENV = {
  MOCKGATEWAY_ENABLED: "true",
  MOCKGATEWAY_BASE_URL: "https://mockgateway.com",
  MOCKGATEWAY_SLUG: "razorpay-rtnzio",
  MOCKGATEWAY_API_KEY: "test_key_placeholder",
};

function enabled(contract: GatewayContract = DOCUMENTED_DEFAULT_CONTRACT): EnabledConfig {
  const config = readMockGatewayConfig(ENV, contract);
  if (config.status !== "enabled") throw new Error(config.reasons.join());
  return config;
}

const ID = "9f8c2a1e-0000-4000-8000-000000000001";
const verified = (body: Record<string, unknown>) =>
  jsonResponse(200, { payment_id: ID, status: "captured", amount: "30000.00", currency: "INR", ...body });

describe("verifyPayment", () => {
  it("never calls the gateway while the adapter is disabled", async () => {
    const { fetch, calls } = replay();
    expect((await verifyPayment(readMockGatewayConfig({ ...ENV, MOCKGATEWAY_ENABLED: undefined }, CONFIGURED_CONTRACT), ID, { fetch })).kind).toBe("disabled");
    expect(calls).toHaveLength(0);
  });

  it("reads a pending payment, with its amount in paise", async () => {
    const { fetch, calls } = replay("controlled-verify-pending");
    expect(await verifyPayment(enabled(), ID, { fetch })).toEqual({
      kind: "observed",
      paymentId: ID,
      status: "pending",
      providerStatus: "pending",
      amountMinor: 30000,
      currency: "INR",
      reference: null,
    });
    expect(calls[0].url).toBe(`https://mockgateway.com/api/pg/razorpay-rtnzio/verify/${ID}`);
    expect(calls[0].init.method).toBe("GET");
  });

  it("maps gateway statuses through the contract and keeps the raw status", async () => {
    const { fetch } = replay(verified({}), verified({ status: "authorized" }), verified({ status: "refunded" }));
    expect(await verifyPayment(enabled(), ID, { fetch })).toMatchObject({ status: "paid", providerStatus: "captured" });
    expect(await verifyPayment(enabled(), ID, { fetch })).toMatchObject({ status: "authorized" });
    expect(await verifyPayment(enabled(), ID, { fetch })).toMatchObject({ status: "unknown", providerStatus: "refunded" });
  });

  it("does not match a status name inherited from Object", async () => {
    const { fetch } = replay(verified({ status: "constructor" }));
    expect(await verifyPayment(enabled(), ID, { fetch })).toMatchObject({ status: "unknown" });
  });

  it("reads major-unit amounts exactly, as strings or numbers", async () => {
    const major = enabled({ ...DOCUMENTED_DEFAULT_CONTRACT, amountUnit: "major" });
    const { fetch } = replay(verified({ amount: "300.00" }), verified({ amount: 300.5 }), verified({ amount: "0.07" }));
    expect(await verifyPayment(major, ID, { fetch })).toMatchObject({ amountMinor: 30000 });
    expect(await verifyPayment(major, ID, { fetch })).toMatchObject({ amountMinor: 30050 });
    expect(await verifyPayment(major, ID, { fetch })).toMatchObject({ amountMinor: 7 });
  });

  it.each([
    ["a fractional minor amount", { amount: "30000.50" }],
    ["a negative amount", { amount: "-30000" }],
    ["an exponent", { amount: "3e4" }],
    ["a missing amount", { amount: undefined }],
    ["a missing status", { status: undefined }],
    ["a missing payment id", { payment_id: undefined }],
  ])("refuses %s as an invalid response", async (_, body) => {
    const { fetch } = replay(verified(body));
    expect(await verifyPayment(enabled(), ID, { fetch })).toEqual({ kind: "invalid_response" });
  });

  it("refuses more precision than paise for a major-unit gateway", async () => {
    const { fetch } = replay(verified({ amount: "300.005" }));
    const major = enabled({ ...DOCUMENTED_DEFAULT_CONTRACT, amountUnit: "major" });
    expect(await verifyPayment(major, ID, { fetch })).toEqual({ kind: "invalid_response" });
  });

  it("reports an unknown payment", async () => {
    const { fetch } = replay("controlled-not-found");
    expect(await verifyPayment(enabled(), ID, { fetch })).toEqual({ kind: "not_found" });
  });

  it.each([
    ["refused credentials (recorded 401)", "recorded-init-invalid-credentials", "auth_failed"],
    ["rate limiting", jsonResponse(429, {}), "rate_limited"],
    ["a server error", jsonResponse(502, "<html>bad gateway</html>", "text/html"), "server_error"],
    ["a network failure", new TypeError("fetch failed"), "network"],
  ])("reports %s as unavailable, to retry later", async (_, response, reason) => {
    const { fetch } = replay(response);
    expect(await verifyPayment(enabled(), ID, { fetch })).toEqual({ kind: "unavailable", reason });
  });
});

describe("checkVerifiedPayment", () => {
  const expected = { paymentId: ID, amountMinor: 30000, currency: "INR", reference: "pro_7d1c" };
  const observed = (over: Partial<PaymentObservation> = {}): PaymentObservation => ({
    kind: "observed",
    paymentId: ID,
    status: "paid",
    providerStatus: "captured",
    amountMinor: 30000,
    currency: "INR",
    reference: null,
    ...over,
  });

  it("accepts a paid payment matching the order's payment, price and currency", () => {
    expect(checkVerifiedPayment(observed(), expected)).toEqual({ verdict: "paid" });
    expect(checkVerifiedPayment(observed({ reference: "pro_7d1c" }), expected)).toEqual({ verdict: "paid" });
  });

  it("never accepts authorization alone, or an unknown status", () => {
    expect(checkVerifiedPayment(observed({ status: "authorized" }), expected)).toEqual({ verdict: "pending", status: "authorized" });
    expect(checkVerifiedPayment(observed({ status: "unknown" }), expected)).toEqual({ verdict: "pending", status: "unknown" });
    expect(checkVerifiedPayment(observed({ status: "pending" }), expected)).toEqual({ verdict: "pending", status: "pending" });
  });

  it("reports failure and cancellation", () => {
    expect(checkVerifiedPayment(observed({ status: "failed" }), expected)).toEqual({ verdict: "failed" });
    expect(checkVerifiedPayment(observed({ status: "cancelled" }), expected)).toEqual({ verdict: "cancelled" });
  });

  it("flags any mismatch for review, even when the payment reports paid", () => {
    expect(
      checkVerifiedPayment(
        observed({ paymentId: "pay_other", amountMinor: 29999, currency: "USD", reference: "pro_other" }),
        expected,
      ),
    ).toEqual({ verdict: "mismatch", fields: ["paymentId", "amount", "currency", "reference"] });
  });
});
