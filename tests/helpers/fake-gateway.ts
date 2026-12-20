/**
 * A controlled MockGateway for checkout tests (spec 5, S5-T4): it answers the
 * adapter's init and verify calls in the publicly documented default shape
 * (lib/payments/mockgateway/test-contract.ts), so the whole lifecycle runs
 * without the live gateway. Each test drives what the "provider" says:
 * a payment's status, amount, currency or id, a timeout after success, a
 * refusal. It is NOT the configured gateway's contract.
 */
import { randomUUID } from "node:crypto";
import { readMockGatewayConfig, type EnabledConfig } from "@/lib/payments/mockgateway/config";
import type { GatewayContract } from "@/lib/payments/mockgateway/contract";
import { DOCUMENTED_DEFAULT_CONTRACT } from "@/lib/payments/mockgateway/test-contract";

export const WEBHOOK_SECRET = "test-webhook-secret-0123456789abcdefghij";

/** The same contract, with verify also echoing our reference (to link an init that returned no payment id). */
export const CONTRACT_WITH_REFERENCE: GatewayContract = {
  ...DOCUMENTED_DEFAULT_CONTRACT,
  verify: { ...DOCUMENTED_DEFAULT_CONTRACT.verify!, referencePath: "reference" },
};

export function enabledGateway(
  contract: GatewayContract = DOCUMENTED_DEFAULT_CONTRACT,
  webhookSecret: string = WEBHOOK_SECRET,
): EnabledConfig {
  const config = readMockGatewayConfig(
    {
      MOCKGATEWAY_ENABLED: "true",
      MOCKGATEWAY_BASE_URL: "https://mockgateway.com",
      MOCKGATEWAY_SLUG: "razorpay-test",
      MOCKGATEWAY_API_KEY: "test_key_placeholder",
      MOCKGATEWAY_API_SECRET: "test_secret_placeholder",
      MOCKGATEWAY_WEBHOOK_SECRET: webhookSecret,
    },
    contract,
  );
  if (config.status !== "enabled") throw new Error(config.reasons.join());
  return config;
}

export interface FakePayment {
  id: string;
  reference: string;
  status: string;
  amount: number | string;
  currency: string;
  /** What verify reports as the payment id (a conflicting id when changed). */
  reportedId?: string;
}

type InitBehaviour =
  | "create"
  /** The payment is created, then the answer never arrives. */
  | "timeout_after_create"
  /** 401: nothing is created. */
  | "reject"
  /** 503: unknown whether anything was created. */
  | "server_error";

export class FakeGateway {
  payments = new Map<string, FakePayment>();
  initCalls = 0;
  verifyCalls = 0;
  init: InitBehaviour = "create";
  /** Verify answers 503 this many times before answering normally. */
  verifyFailures = 0;
  /** Verify answers 404 this many times (the provider doesn't know the payment yet) before answering normally. */
  verifyNotFound = 0;

  /** The payment created for a reference, if any. */
  forReference(reference: string): FakePayment | undefined {
    return [...this.payments.values()].find((p) => p.reference === reference);
  }

  set(id: string, change: Partial<FakePayment>) {
    const payment = this.payments.get(id);
    if (!payment) throw new Error(`no fake payment ${id}`);
    Object.assign(payment, change);
  }

  /** A payment that exists at the "provider" but is not linked to anything yet. */
  add(payment: Omit<FakePayment, "id"> & { id?: string }): FakePayment {
    const p = { id: payment.id ?? randomUUID(), ...payment } as FakePayment;
    this.payments.set(p.id, p);
    return p;
  }

  fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (init.method === "POST" && url.pathname.endsWith("/init")) {
      this.initCalls += 1;
      if (this.init === "reject") return json(401, { error: "invalid credentials" });
      if (this.init === "server_error") return json(503, { error: "unavailable" });
      const body = JSON.parse(String(init.body)) as { amount: number; currency: string; reference: string };
      const payment = this.add({ reference: body.reference, status: "pending", amount: body.amount, currency: body.currency });
      if (this.init === "timeout_after_create") {
        const error = new Error("The operation timed out");
        error.name = "TimeoutError";
        throw error;
      }
      return json(200, { payment_id: payment.id, payment_url: `https://mockgateway.com/pg/pay/${payment.id}` });
    }
    const match = /\/verify\/([^/]+)$/.exec(url.pathname);
    if (init.method === "GET" && match) {
      this.verifyCalls += 1;
      if (this.verifyFailures > 0) {
        this.verifyFailures -= 1;
        return json(503, { error: "unavailable" });
      }
      if (this.verifyNotFound > 0) {
        this.verifyNotFound -= 1;
        return json(404, { error: "not found" });
      }
      const payment = this.payments.get(decodeURIComponent(match[1]));
      if (!payment) return json(404, { error: "not found" });
      return json(200, {
        payment_id: payment.reportedId ?? payment.id,
        status: payment.status,
        amount: payment.amount,
        currency: payment.currency,
        reference: payment.reference,
        created_at: new Date().toISOString(),
      });
    }
    return json(404, { error: "unknown endpoint" });
  }) as typeof fetch;
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
