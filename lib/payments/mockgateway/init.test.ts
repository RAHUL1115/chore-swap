import { describe, expect, it } from "vitest";
import { readMockGatewayConfig, type EnabledConfig } from "./config";
import { CONFIGURED_CONTRACT, type GatewayContract } from "./contract";
import { jsonResponse, replay } from "./fixtures";
import { initPayment } from "./client";
import { DOCUMENTED_DEFAULT_CONTRACT } from "./test-contract";

const ENV = {
  MOCKGATEWAY_ENABLED: "true",
  MOCKGATEWAY_BASE_URL: "https://mockgateway.com",
  MOCKGATEWAY_SLUG: "razorpay-rtnzio",
  MOCKGATEWAY_API_KEY: "test_key_placeholder",
  MOCKGATEWAY_API_SECRET: "test_secret_placeholder",
};

function enabled(contract: GatewayContract = DOCUMENTED_DEFAULT_CONTRACT): EnabledConfig {
  const config = readMockGatewayConfig(ENV, contract);
  if (config.status !== "enabled") throw new Error(config.reasons.join());
  return config;
}

const ORDER = { reference: "pro_7d1c", amountMinor: 30000, currency: "INR", idempotencyKey: "attempt-1" };

describe("initPayment", () => {
  it("never calls the gateway while the adapter is disabled", async () => {
    const { fetch, calls } = replay();
    const result = await initPayment(readMockGatewayConfig({ ...ENV, MOCKGATEWAY_ENABLED: undefined }, CONFIGURED_CONTRACT), ORDER, { fetch });
    expect(result.kind).toBe("disabled");
    expect(calls).toHaveLength(0);
  });

  it("creates a payment and returns its id and checkout URL", async () => {
    const { fetch } = replay("controlled-init-created");
    expect(await initPayment(enabled(), ORDER, { fetch })).toEqual({
      kind: "created",
      paymentId: "9f8c2a1e-0000-4000-8000-000000000001",
      checkoutUrl: "https://mockgateway.com/pg/pay/9f8c2a1e-0000-4000-8000-000000000001",
    });
  });

  it("sends the server-owned amount, currency, reference, idempotency key and credentials", async () => {
    const { fetch, calls } = replay("controlled-init-created");
    await initPayment(enabled(), ORDER, { fetch });
    const [{ url, init }] = calls;
    expect(url).toBe("https://mockgateway.com/api/pg/razorpay-rtnzio/init");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ amount: 30000, currency: "INR", reference: "pro_7d1c" });
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer test_key_placeholder");
    expect(headers.get("idempotency-key")).toBe("attempt-1");
    expect(headers.get("content-type")).toBe("application/json");
  });

  it("converts paise to rupees for a gateway that counts in major units", async () => {
    const { fetch, calls } = replay("controlled-init-created");
    await initPayment(enabled({ ...DOCUMENTED_DEFAULT_CONTRACT, amountUnit: "major" }), { ...ORDER, amountMinor: 30050 }, { fetch });
    expect(JSON.parse(String(calls[0].init.body)).amount).toBe(300.5);
  });

  it.each([
    [{ kind: "basic" as const }, "authorization", `Basic ${Buffer.from("test_key_placeholder:test_secret_placeholder").toString("base64")}`],
    [{ kind: "header" as const, name: "x-api-key" }, "x-api-key", "test_key_placeholder"],
  ])("authenticates with the contract's scheme %#", async (auth, header, value) => {
    const { fetch, calls } = replay("controlled-init-created");
    await initPayment(enabled({ ...DOCUMENTED_DEFAULT_CONTRACT, auth }), ORDER, { fetch });
    expect(new Headers(calls[0].init.headers).get(header)).toBe(value);
  });

  it("sends a query-parameter key in the URL", async () => {
    const { fetch, calls } = replay("controlled-init-created");
    await initPayment(enabled({ ...DOCUMENTED_DEFAULT_CONTRACT, auth: { kind: "query", name: "api_key" } }), ORDER, { fetch });
    expect(calls[0].url).toBe("https://mockgateway.com/api/pg/razorpay-rtnzio/init?api_key=test_key_placeholder");
  });

  it("reports refused credentials as a definite rejection (recorded 401 from the configured gateway)", async () => {
    const { fetch } = replay("recorded-init-invalid-credentials");
    expect(await initPayment(enabled(), ORDER, { fetch })).toEqual({ kind: "rejected", reason: "auth_failed", httpStatus: 401 });
  });

  it("reports a validation failure as a definite rejection", async () => {
    const { fetch } = replay("controlled-validation-failed");
    expect(await initPayment(enabled(), ORDER, { fetch })).toEqual({ kind: "rejected", reason: "invalid_request", httpStatus: 422 });
  });

  it("reports an unknown gateway as a definite rejection (recorded 404)", async () => {
    const { fetch } = replay("recorded-unknown-gateway");
    expect(await initPayment(enabled(), ORDER, { fetch })).toEqual({ kind: "rejected", reason: "gateway_not_found", httpStatus: 404 });
  });

  it.each([
    ["rate limited", jsonResponse(429, { error: "Too many" }), "rate_limited"],
    ["server error", jsonResponse(503, "<html>down</html>", "text/html"), "server_error"],
    ["network failure", new TypeError("fetch failed"), "network"],
    ["timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["HTML body on 200", jsonResponse(200, "<html>ok</html>", "text/html"), "malformed_response"],
    ["missing id", jsonResponse(200, { payment_url: "https://mockgateway.com/pg/pay/x" }), "malformed_response"],
  ])("treats %s as uncertain: a payment may exist, so never start a replacement", async (_, response, reason) => {
    const { fetch } = replay(response);
    expect(await initPayment(enabled(), ORDER, { fetch })).toEqual({ kind: "uncertain", reason, paymentId: null });
  });

  it("refuses a checkout URL outside the gateway's origins but keeps the payment id for reconciliation", async () => {
    const { fetch } = replay(jsonResponse(200, { payment_id: "pay_1", payment_url: "https://evil.example/pay/pay_1" }));
    expect(await initPayment(enabled(), ORDER, { fetch })).toEqual({
      kind: "uncertain",
      reason: "untrusted_checkout_url",
      paymentId: "pay_1",
    });
  });

  it("refuses a non-https checkout URL on the gateway's host", async () => {
    const { fetch } = replay(jsonResponse(200, { payment_id: "pay_1", payment_url: "http://mockgateway.com/pg/pay/pay_1" }));
    expect((await initPayment(enabled(), ORDER, { fetch })).kind).toBe("uncertain");
  });

  it("rejects programmer errors before calling the gateway", async () => {
    const { fetch, calls } = replay();
    await expect(initPayment(enabled(), { ...ORDER, amountMinor: 300.5 }, { fetch })).rejects.toThrow(/amountMinor/);
    await expect(initPayment(enabled(), { ...ORDER, currency: "inr" }, { fetch })).rejects.toThrow(/currency/);
    await expect(initPayment(enabled(), { ...ORDER, reference: "" }, { fetch })).rejects.toThrow(/reference/);
    expect(calls).toHaveLength(0);
  });
});
