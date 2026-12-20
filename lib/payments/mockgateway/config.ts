import { CONFIGURED_CONTRACT, missingContractParts, type GatewayContract } from "./contract";

export type MockGatewayEnv = Partial<Record<string, string | undefined>>;

export type WebhookConfig =
  | { status: "enabled"; secret: string }
  | { status: "disabled"; reason: "secret_missing" | "secret_too_short" | "secret_invalid" };

export type EnabledConfig = {
  status: "enabled";
  contract: GatewayContract;
  baseUrl: string;
  initUrl: string;
  verifyUrl: (paymentId: string) => string;
  apiKey: string;
  apiSecret: string;
  webhooks: WebhookConfig;
};

/** Reasons never contain a setting's value, so they are safe to log. */
export type DisabledConfig = { status: "disabled"; reasons: string[] };

export type MockGatewayConfig = EnabledConfig | DisabledConfig;

const MIN_WEBHOOK_SECRET = 32;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The adapter's on/off switch. It is enabled only when MOCKGATEWAY_ENABLED is
 * exactly "true", every setting the contract needs is present and safe, and
 * the contract is complete and confirmed. Otherwise every reason is listed.
 */
export function readMockGatewayConfig(
  env: MockGatewayEnv,
  contract: GatewayContract = CONFIGURED_CONTRACT,
): MockGatewayConfig {
  const reasons: string[] = [];
  if (env.MOCKGATEWAY_ENABLED !== "true") reasons.push("flag_off");
  if (!contract.confirmed) reasons.push("contract_unconfirmed");
  reasons.push(...missingContractParts(contract).map((part) => `contract_missing:${part}`));

  const setting = (name: string) => {
    const value = env[name]?.trim() ?? "";
    if (!value) reasons.push(`setting_missing:${name}`);
    return value;
  };

  const baseUrl = setting("MOCKGATEWAY_BASE_URL");
  if (baseUrl && !isHttpsOrigin(baseUrl)) reasons.push("setting_invalid:MOCKGATEWAY_BASE_URL");
  const slug = setting("MOCKGATEWAY_SLUG");
  if (slug && !SLUG.test(slug)) reasons.push("setting_invalid:MOCKGATEWAY_SLUG");
  const apiKey = setting("MOCKGATEWAY_API_KEY");
  const apiSecret = contract.auth?.kind === "basic" ? setting("MOCKGATEWAY_API_SECRET") : (env.MOCKGATEWAY_API_SECRET ?? "");

  if (reasons.length > 0) return { status: "disabled", reasons };

  const api = `${baseUrl}/api/pg/${slug}`;
  return {
    status: "enabled",
    contract,
    baseUrl,
    initUrl: `${api}/init`,
    verifyUrl: (paymentId) => `${api}/verify/${encodeURIComponent(paymentId)}`,
    apiKey,
    apiSecret,
    webhooks: webhookConfig(env.MOCKGATEWAY_WEBHOOK_SECRET?.trim() ?? ""),
  };
}

function webhookConfig(secret: string): WebhookConfig {
  if (!secret) return { status: "disabled", reason: "secret_missing" };
  if (secret.length < MIN_WEBHOOK_SECRET) return { status: "disabled", reason: "secret_too_short" };
  // Printable ASCII without commas, so a repeated header can be told apart.
  if (!/^[\x21-\x2b\x2d-\x7e]+$/.test(secret)) return { status: "disabled", reason: "secret_invalid" };
  return { status: "enabled", secret };
}

function isHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value;
  } catch {
    return false;
  }
}
