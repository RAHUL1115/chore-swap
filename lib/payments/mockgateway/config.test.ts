import { describe, expect, it } from "vitest";
import { CONFIGURED_CONTRACT } from "./contract";
import { readMockGatewayConfig } from "./config";
import { DOCUMENTED_DEFAULT_CONTRACT } from "./test-contract";

// Placeholder values only: never real credentials.
const ENV = {
  MOCKGATEWAY_ENABLED: "true",
  MOCKGATEWAY_BASE_URL: "https://mockgateway.com",
  MOCKGATEWAY_SLUG: "razorpay-rtnzio",
  MOCKGATEWAY_API_KEY: "test_key_placeholder",
  MOCKGATEWAY_API_SECRET: "test_secret_placeholder",
  MOCKGATEWAY_WEBHOOK_SECRET: "",
};

describe("readMockGatewayConfig", () => {
  it("is disabled by default, when the flag is absent", () => {
    const config = readMockGatewayConfig({ ...ENV, MOCKGATEWAY_ENABLED: undefined }, DOCUMENTED_DEFAULT_CONTRACT);
    expect(config.status).toBe("disabled");
    expect(config.status === "disabled" && config.reasons).toContain("flag_off");
  });

  it("only treats the exact value true as on", () => {
    for (const value of ["1", "TRUE", "yes", " true"]) {
      const config = readMockGatewayConfig({ ...ENV, MOCKGATEWAY_ENABLED: value }, DOCUMENTED_DEFAULT_CONTRACT);
      expect(config.status, value).toBe("disabled");
    }
  });

  it("stays disabled with the flag on while the configured gateway's contract is unconfirmed", () => {
    const config = readMockGatewayConfig(ENV, CONFIGURED_CONTRACT);
    expect(config.status).toBe("disabled");
    if (config.status !== "disabled") return;
    expect(config.reasons).toContain("contract_unconfirmed");
    expect(config.reasons).toEqual(
      expect.arrayContaining(["contract_missing:auth", "contract_missing:amountUnit", "contract_missing:init"]),
    );
  });

  it("uses the configured gateway's contract by default", () => {
    const config = readMockGatewayConfig(ENV);
    expect(config.status === "disabled" && config.reasons).toContain("contract_unconfirmed");
  });

  it("is enabled with the flag on, complete settings and a confirmed contract", () => {
    const config = readMockGatewayConfig(ENV, DOCUMENTED_DEFAULT_CONTRACT);
    expect(config.status).toBe("enabled");
    if (config.status !== "enabled") return;
    expect(config.initUrl).toBe("https://mockgateway.com/api/pg/razorpay-rtnzio/init");
    expect(config.verifyUrl("pay 1/x")).toBe("https://mockgateway.com/api/pg/razorpay-rtnzio/verify/pay%201%2Fx");
  });

  it("names each missing or unsafe setting without echoing its value", () => {
    const config = readMockGatewayConfig(
      { ...ENV, MOCKGATEWAY_BASE_URL: "http://mockgateway.com", MOCKGATEWAY_SLUG: "../x", MOCKGATEWAY_API_KEY: "" },
      DOCUMENTED_DEFAULT_CONTRACT,
    );
    expect(config.status === "disabled" && config.reasons).toEqual(
      expect.arrayContaining(["setting_invalid:MOCKGATEWAY_BASE_URL", "setting_invalid:MOCKGATEWAY_SLUG", "setting_missing:MOCKGATEWAY_API_KEY"]),
    );
    expect(JSON.stringify(config)).not.toContain("test_secret_placeholder");
  });

  it("requires the API secret only for a contract whose auth uses it", () => {
    const basic = { ...DOCUMENTED_DEFAULT_CONTRACT, auth: { kind: "basic" as const } };
    const withoutSecret = { ...ENV, MOCKGATEWAY_API_SECRET: "" };
    expect(readMockGatewayConfig(withoutSecret, DOCUMENTED_DEFAULT_CONTRACT).status).toBe("enabled");
    const config = readMockGatewayConfig(withoutSecret, basic);
    expect(config.status === "disabled" && config.reasons).toContain("setting_missing:MOCKGATEWAY_API_SECRET");
  });

  it("enables webhooks only with a printable, comma-free webhook secret of at least 32 characters", () => {
    const off = readMockGatewayConfig(ENV, DOCUMENTED_DEFAULT_CONTRACT);
    expect(off.status === "enabled" && off.webhooks).toEqual({ status: "disabled", reason: "secret_missing" });
    const short = readMockGatewayConfig({ ...ENV, MOCKGATEWAY_WEBHOOK_SECRET: "short" }, DOCUMENTED_DEFAULT_CONTRACT);
    expect(short.status === "enabled" && short.webhooks).toEqual({ status: "disabled", reason: "secret_too_short" });
    const comma = readMockGatewayConfig({ ...ENV, MOCKGATEWAY_WEBHOOK_SECRET: `${"w".repeat(32)},x` }, DOCUMENTED_DEFAULT_CONTRACT);
    expect(comma.status === "enabled" && comma.webhooks).toEqual({ status: "disabled", reason: "secret_invalid" });
    const on = readMockGatewayConfig({ ...ENV, MOCKGATEWAY_WEBHOOK_SECRET: "w".repeat(32) }, DOCUMENTED_DEFAULT_CONTRACT);
    expect(on.status === "enabled" && on.webhooks.status).toBe("enabled");
  });
});
