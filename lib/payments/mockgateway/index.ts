import "server-only";
import { readMockGatewayConfig, type MockGatewayConfig } from "./config";

/**
 * MockGateway adapter (simulated payments). Server-only: it holds the gateway
 * credentials. Disabled unless MOCKGATEWAY_ENABLED=true and the configured
 * gateway's contract is confirmed (see ./contract.ts and
 * docs/research/mockgateway.md).
 */
export function mockGatewayConfig(): MockGatewayConfig {
  return readMockGatewayConfig(process.env);
}

export { initPayment, verifyPayment, checkVerifiedPayment } from "./client";
export type { InitRequest, InitResult, VerifyResult, PaymentObservation, ExpectedPayment, Verdict, Transport } from "./client";
export { authenticateWebhook } from "./webhook";
export type { WebhookAuthentication } from "./webhook";
export type { MockGatewayConfig, EnabledConfig, DisabledConfig } from "./config";
export type { PaymentStatus } from "./contract";
