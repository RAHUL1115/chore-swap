import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkVerifiedPayment, initPayment, verifyPayment } from "@/lib/payments/mockgateway/client";
import { readMockGatewayConfig } from "@/lib/payments/mockgateway/config";
import { CONFIGURED_CONTRACT } from "@/lib/payments/mockgateway/contract";

/**
 * Live smoke check of the configured MockGateway gateway (simulated money).
 * Run by hand: `npm run smoke:mockgateway`. Never in CI. Uses 2 requests
 * (limit: 120/min per IP). It ignores MOCKGATEWAY_ENABLED and the contract's
 * `confirmed` flag, which this run is meant to justify, but still needs every
 * contract part filled in. Prints identifiers and statuses, never credentials.
 *
 * To check a completed payment too: complete the printed checkout URL in a
 * browser with a success scenario, then rerun with MOCKGATEWAY_SMOKE_PAYMENT_ID
 * set to the printed payment id.
 */
const PRICE = { amountMinor: 30000, currency: "INR" };

const config = readMockGatewayConfig({ ...process.env, MOCKGATEWAY_ENABLED: "true" }, { ...CONFIGURED_CONTRACT, confirmed: true });

describe("MockGateway live smoke", () => {
  it("has every setting and contract part it needs", () => {
    expect(config.status === "disabled" ? config.reasons : []).toEqual([]);
  });

  it("initialises one simulated payment and verifies it", async () => {
    const existing = process.env.MOCKGATEWAY_SMOKE_PAYMENT_ID?.trim();
    let paymentId = existing;
    if (!paymentId) {
      const reference = `smoke-${Date.now()}`;
      const created = await initPayment(config, { reference, ...PRICE, idempotencyKey: randomUUID() });
      console.info("init:", JSON.stringify(created));
      expect(created.kind).toBe("created");
      if (created.kind !== "created") return;
      paymentId = created.paymentId;
    }

    const observed = await verifyPayment(config, paymentId);
    console.info("verify:", JSON.stringify(observed));
    expect(observed.kind).toBe("observed");
    if (observed.kind !== "observed") return;
    const verdict = checkVerifiedPayment(observed, { paymentId, ...PRICE });
    console.info("verdict:", JSON.stringify(verdict));
    expect(verdict.verdict).toBe(existing ? "paid" : "pending");
  });
});
