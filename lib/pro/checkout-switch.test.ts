import { describe, expect, it } from "vitest";
import { readMockGatewayConfig } from "@/lib/payments/mockgateway/config";
import { CONFIGURED_CONTRACT } from "@/lib/payments/mockgateway/contract";
import { enabledGateway } from "@/tests/helpers/fake-gateway";
import { cronSecret, newCheckoutEnabled } from "./checkout-switch";

// A controlled contract with placeholder settings, and the configured gateway (contract unknown).
const enabled = enabledGateway();
const configured = readMockGatewayConfig({ ...process.env, MOCKGATEWAY_ENABLED: "true" }, CONFIGURED_CONTRACT);

describe("newCheckoutEnabled", () => {
  it("is off today: the configured gateway's contract is unknown, whatever the switch says", () => {
    expect(configured.status).toBe("disabled");
    expect(newCheckoutEnabled({ PRO_CHECKOUT_ENABLED: "true" }, configured)).toBe(false);
  });

  it("needs both the switch and an enabled adapter", () => {
    expect(newCheckoutEnabled({ PRO_CHECKOUT_ENABLED: "true" }, enabled)).toBe(true);
    for (const value of [undefined, "", "false", "TRUE", "1", " true"]) {
      expect(newCheckoutEnabled({ PRO_CHECKOUT_ENABLED: value }, enabled)).toBe(false);
    }
  });
});

describe("cronSecret", () => {
  it("keeps the reconcile route shut without a long enough secret", () => {
    expect(cronSecret({})).toBeNull();
    expect(cronSecret({ CRON_SECRET: "short" })).toBeNull();
    expect(cronSecret({ CRON_SECRET: "x".repeat(32) })).toBe("x".repeat(32));
  });
});
