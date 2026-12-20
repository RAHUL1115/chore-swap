import type { EnabledConfig, MockGatewayConfig } from "./config";
import type { FieldPath, GatewayContract, PaymentStatus } from "./contract";

export type Transport = { fetch?: typeof fetch; timeoutMs?: number };

export type InitRequest = {
  /** Our stable order reference. */
  reference: string;
  /** Server-owned price in paise. Never taken from the browser. */
  amountMinor: number;
  currency: string;
  /** Stable per attempt, so a retried init cannot create a second payment where the gateway supports it. */
  idempotencyKey: string;
};

export type InitResult =
  | { kind: "disabled"; reasons: string[] }
  | { kind: "created"; paymentId: string; checkoutUrl: string }
  /** The gateway definitely created nothing. */
  | { kind: "rejected"; reason: "auth_failed" | "invalid_request" | "gateway_not_found"; httpStatus: number }
  /**
   * A payment may or may not exist. Keep the attempt pending and reconcile it
   * (verify `paymentId` when known); never start a replacement payment.
   */
  | {
      kind: "uncertain";
      reason: "timeout" | "network" | "rate_limited" | "server_error" | "malformed_response" | "untrusted_checkout_url";
      paymentId: string | null;
    };

const DEFAULT_TIMEOUT_MS = 10_000;

/** Start a payment on the gateway. Server-only; call it outside any database lock. */
export async function initPayment(config: MockGatewayConfig, order: InitRequest, transport: Transport = {}): Promise<InitResult> {
  if (config.status !== "enabled") return { kind: "disabled", reasons: config.reasons };
  checkOrder(order);
  const init = config.contract.init!;

  const body: Record<string, unknown> = {};
  setPath(body, init.amountField, toGatewayAmount(order.amountMinor, config.contract));
  setPath(body, init.currencyField, order.currency);
  if (init.referenceField) setPath(body, init.referenceField, order.reference);

  const headers = new Headers({ "content-type": "application/json" });
  if (init.idempotencyHeader) headers.set(init.idempotencyHeader, order.idempotencyKey);

  const response = await send(config, config.initUrl, { method: "POST", headers, body: JSON.stringify(body) }, transport);
  if (response.kind === "failed") return { kind: "uncertain", reason: response.reason, paymentId: null };

  const { status, json } = response;
  if (status === 401 || status === 403) return { kind: "rejected", reason: "auth_failed", httpStatus: status };
  if (status === 400 || status === 422) return { kind: "rejected", reason: "invalid_request", httpStatus: status };
  if (status === 404) return { kind: "rejected", reason: "gateway_not_found", httpStatus: status };
  if (status === 429) return { kind: "uncertain", reason: "rate_limited", paymentId: null };
  if (status < 200 || status >= 300) return { kind: "uncertain", reason: "server_error", paymentId: null };

  const paymentId = stringAt(json, init.paymentIdPath);
  const checkoutUrl = stringAt(json, init.checkoutUrlPath);
  if (!paymentId || !checkoutUrl) return { kind: "uncertain", reason: "malformed_response", paymentId };
  if (!isTrustedCheckoutUrl(checkoutUrl, config.contract)) {
    return { kind: "uncertain", reason: "untrusted_checkout_url", paymentId };
  }
  return { kind: "created", paymentId, checkoutUrl };
}

export type PaymentObservation = {
  kind: "observed";
  paymentId: string;
  status: PaymentStatus;
  /** The gateway's own status value, for diagnostics. */
  providerStatus: string;
  amountMinor: number;
  currency: string;
  reference: string | null;
};

export type VerifyResult =
  | { kind: "disabled"; reasons: string[] }
  | PaymentObservation
  | { kind: "not_found" }
  /** No observation this time; retry with backoff. */
  | { kind: "unavailable"; reason: "timeout" | "network" | "rate_limited" | "server_error" | "auth_failed" }
  /** The gateway answered with something the contract does not describe. Never unlocks anything. */
  | { kind: "invalid_response" };

/** Read a payment's current state on the gateway. Server-only; call it outside any database lock. */
export async function verifyPayment(config: MockGatewayConfig, paymentId: string, transport: Transport = {}): Promise<VerifyResult> {
  if (config.status !== "enabled") return { kind: "disabled", reasons: config.reasons };
  if (!paymentId.trim()) throw new TypeError("paymentId is required");
  const verify = config.contract.verify!;

  const response = await send(config, config.verifyUrl(paymentId), { method: "GET" }, transport);
  if (response.kind === "failed") return { kind: "unavailable", reason: response.reason };
  const { status, json } = response;
  if (status === 401 || status === 403) return { kind: "unavailable", reason: "auth_failed" };
  if (status === 404) return { kind: "not_found" };
  if (status === 429) return { kind: "unavailable", reason: "rate_limited" };
  if (status >= 500) return { kind: "unavailable", reason: "server_error" };
  if (status < 200 || status >= 300) return { kind: "invalid_response" };

  const observedId = stringAt(json, verify.paymentIdPath);
  const providerStatus = stringAt(json, verify.statusPath);
  const currency = stringAt(json, verify.currencyPath);
  const amountMinor = toMinorUnits(valueAt(json, verify.amountPath), config.contract);
  if (!observedId || !providerStatus || !currency || amountMinor === null) return { kind: "invalid_response" };
  // A configured reference must be present: a payment that doesn't name our
  // order can never be matched to one, so it is never treated as ours.
  const reference = verify.referencePath ? stringAt(json, verify.referencePath) : null;
  if (verify.referencePath && !reference) return { kind: "invalid_response" };

  const statuses = config.contract.statuses!;
  return {
    kind: "observed",
    paymentId: observedId,
    status: Object.hasOwn(statuses, providerStatus) ? statuses[providerStatus] : "unknown",
    providerStatus,
    amountMinor,
    currency,
    reference,
  };
}

export type ExpectedPayment = { paymentId: string; amountMinor: number; currency: string; reference?: string };

export type Verdict =
  | { verdict: "paid" }
  | { verdict: "pending"; status: "pending" | "authorized" | "unknown" }
  | { verdict: "failed" }
  | { verdict: "cancelled" }
  /** Conflicts with the order: flag for review, never finalize. */
  | { verdict: "mismatch"; fields: ("paymentId" | "amount" | "currency" | "reference")[] };

/**
 * Whether an observation finalizes the order. Only a paid (captured) payment
 * with the order's payment id, price and currency does; authorization alone
 * never does.
 */
export function checkVerifiedPayment(observation: PaymentObservation, expected: ExpectedPayment): Verdict {
  const fields: ("paymentId" | "amount" | "currency" | "reference")[] = [];
  if (observation.paymentId !== expected.paymentId) fields.push("paymentId");
  if (observation.amountMinor !== expected.amountMinor) fields.push("amount");
  if (observation.currency !== expected.currency) fields.push("currency");
  if (expected.reference !== undefined && observation.reference !== null && observation.reference !== expected.reference) {
    fields.push("reference");
  }
  if (fields.length > 0) return { verdict: "mismatch", fields };
  switch (observation.status) {
    case "paid":
      return { verdict: "paid" };
    case "failed":
      return { verdict: "failed" };
    case "cancelled":
      return { verdict: "cancelled" };
    default:
      return { verdict: "pending", status: observation.status };
  }
}

/** Exact decimal → paise, without floating point. `null` if it is not a valid amount. */
function toMinorUnits(value: unknown, contract: GatewayContract): number | null {
  const text = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== "string") return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) return null;
  const [, whole, fraction = ""] = match;
  let minor: number;
  if (contract.amountUnit === "major") {
    if (/[1-9]/.test(fraction.slice(2))) return null;
    minor = Number(whole) * 100 + Number(fraction.slice(0, 2).padEnd(2, "0"));
  } else {
    if (/[1-9]/.test(fraction)) return null;
    minor = Number(whole);
  }
  return Number.isSafeInteger(minor) ? minor : null;
}

type Sent =
  | { kind: "answered"; status: number; json: unknown }
  | { kind: "failed"; reason: "timeout" | "network" };

/** One authenticated request. Non-JSON bodies come back as `json: undefined`. */
export async function send(config: EnabledConfig, url: string, init: RequestInit, transport: Transport): Promise<Sent> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  const target = new URL(url);
  const auth = config.contract.auth!;
  if (auth.kind === "basic") {
    headers.set("authorization", `Basic ${Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString("base64")}`);
  } else if (auth.kind === "bearer") {
    headers.set("authorization", `Bearer ${config.apiKey}`);
  } else if (auth.kind === "header") {
    headers.set(auth.name, config.apiKey);
  } else {
    target.searchParams.set(auth.name, config.apiKey);
  }

  const doFetch = transport.fetch ?? fetch;
  try {
    const response = await doFetch(target.toString(), {
      ...init,
      headers,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(transport.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    const text = await response.text();
    return { kind: "answered", status: response.status, json: parseJson(text) };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return { kind: "failed", reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network" };
  }
}

function checkOrder(order: InitRequest) {
  if (!Number.isSafeInteger(order.amountMinor) || order.amountMinor <= 0) {
    throw new TypeError("amountMinor must be a positive whole number of paise");
  }
  if (!/^[A-Z]{3}$/.test(order.currency)) throw new TypeError("currency must be an ISO 4217 code");
  if (!order.reference.trim()) throw new TypeError("reference is required");
  if (!order.idempotencyKey.trim()) throw new TypeError("idempotencyKey is required");
}

function toGatewayAmount(amountMinor: number, contract: GatewayContract): number {
  return contract.amountUnit === "major" ? amountMinor / 100 : amountMinor;
}

function isTrustedCheckoutUrl(value: string, contract: GatewayContract): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (contract.checkoutOrigins ?? []).includes(url.origin);
  } catch {
    return false;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function valueAt(json: unknown, path: FieldPath): unknown {
  let value: unknown = json;
  for (const key of path.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

export function stringAt(json: unknown, path: FieldPath): string | null {
  const value = valueAt(json, path);
  return typeof value === "string" && value.trim() ? value : null;
}

function setPath(target: Record<string, unknown>, path: FieldPath, value: unknown) {
  const keys = path.split(".");
  let node = target;
  for (const key of keys.slice(0, -1)) {
    node[key] ??= {};
    node = node[key] as Record<string, unknown>;
  }
  node[keys[keys.length - 1]] = value;
}
