import type { SupabaseClient } from "@supabase/supabase-js";
import { initPayment, verifyPayment, type Transport, type VerifyResult } from "@/lib/payments/mockgateway/client";
import type { MockGatewayConfig } from "@/lib/payments/mockgateway/config";
import { authenticateWebhook } from "@/lib/payments/mockgateway/webhook";
import { errorCode } from "@/lib/errors/codes";

/**
 * The Household Pro purchase lifecycle on the server (S5-T4): starting
 * checkout, verifying payments, webhooks and the scheduled reconcile. The
 * database owns every state change (begin_pro_checkout, claim_pro_init,
 * record_pro_init, record_pro_observation, finalize_pro_order, …) and rechecks
 * what it is told; this module only calls the gateway adapter between those
 * calls, never inside a Household lock
 * (docs/specs/01-database-design.md, "Spec 5 decisions: checkout and finalization").
 *
 * `db` must be the trusted server client (lib/payments/admin-db.ts): the
 * gateway-facing functions refuse everyone else. Identity comes from the
 * caller, who verified the signed-in Account first.
 */
export interface CheckoutDeps {
  db: SupabaseClient;
  gateway: MockGatewayConfig;
  /** The "new checkout" switch (lib/pro/checkout-switch.ts). Reconciliation ignores it. */
  newCheckout: boolean;
  transport?: Transport;
  /** Between verify retries; tests skip the wait. */
  sleep?: (ms: number) => Promise<void>;
}

export type BeginOutcome =
  /** Send the purchaser to the gateway's checkout page. */
  | { kind: "redirect"; url: string }
  /** A payment may exist: keep checking, never start another. */
  | { kind: "pending"; detail: "uncertain" | "processing" }
  /** The gateway refused to start it; nothing was created. */
  | { kind: "failed" }
  | { kind: "roster_changed" }
  | { kind: "unavailable"; reason: string }
  /** The order is past checkout (verified, finalized, failed, review_required, cancelled, expired). */
  | { kind: "status"; status: string }
  | { kind: "error"; code: string };

type Attempt = { id: string; status: string; sent: boolean; checkout_url: string | null };

/** Starts or resumes the purchaser's checkout. */
export async function beginCheckout(
  deps: CheckoutDeps,
  input: { accountId: string; actorId: string; orderId: string },
): Promise<BeginOutcome> {
  if (!deps.newCheckout || deps.gateway.status !== "enabled") return { kind: "unavailable", reason: "checkout_disabled" };

  const begun = await deps.db.rpc("begin_pro_checkout", {
    p_account: input.accountId,
    p_actor: input.actorId,
    p_order: input.orderId,
  });
  if (begun.error) return { kind: "error", code: errorCode(begun.error) ?? "failed" };
  const result = begun.data as { status: string; attempt?: Attempt | null };
  if (result.status === "roster_changed") return { kind: "roster_changed" };
  if (["household_archived", "already_pro", "under_review", "not_inr"].includes(result.status)) {
    return { kind: "unavailable", reason: result.status };
  }
  const attempt = result.attempt;
  if (!attempt || (result.status !== "started" && result.status !== "pending")) return { kind: "status", status: result.status };
  if (attempt.checkout_url) return { kind: "redirect", url: attempt.checkout_url };
  if (attempt.sent || attempt.status !== "created") return { kind: "pending", detail: attempt.status === "uncertain" ? "uncertain" : "processing" };

  const claim = await deps.db.rpc("claim_pro_init", { p_attempt: attempt.id });
  if (claim.error) return { kind: "error", code: "failed" };
  const claimed = claim.data as { send: boolean; status?: string; idempotency_key: string; reference: string; amount: number; currency: string };
  // Not sent because the Household stopped being eligible: the order ended.
  if (!claimed.send && claimed.status === "failed") return { kind: "failed" };
  if (!claimed.send) return { kind: "pending", detail: "processing" };

  // Outside every lock. Persisted before the call: the attempt and its key.
  const init = await initPayment(
    deps.gateway,
    { reference: claimed.reference, amountMinor: claimed.amount, currency: claimed.currency, idempotencyKey: claimed.idempotency_key },
    deps.transport,
  );
  const recorded = await deps.db.rpc(
    "record_pro_init",
    init.kind === "created"
      ? { p_attempt: attempt.id, p_kind: "created", p_payment_id: init.paymentId, p_checkout_url: init.checkoutUrl }
      : init.kind === "rejected"
        ? { p_attempt: attempt.id, p_kind: "rejected", p_reason: init.reason }
        : init.kind === "uncertain"
          ? { p_attempt: attempt.id, p_kind: "uncertain", p_reason: init.reason, p_payment_id: init.paymentId }
          : { p_attempt: attempt.id, p_kind: "uncertain", p_reason: "disabled" },
  );
  // Unrecorded: the attempt turns 'uncertain' on its own after a short while.
  if (recorded.error) return { kind: "pending", detail: "uncertain" };
  const after = recorded.data as { status: string; checkout_url: string | null };
  if (after.status === "pending" && after.checkout_url) return { kind: "redirect", url: after.checkout_url };
  if (after.status === "failed") return { kind: "failed" };
  return { kind: "pending", detail: "uncertain" };
}

const VERIFY_TRIES = 3;
const RETRY_DELAYS_MS = [300, 1000];

/** One payment's state, retrying a gateway that's briefly unavailable (bounded). */
async function verifyWithRetry(deps: CheckoutDeps, paymentId: string): Promise<VerifyResult> {
  let result: VerifyResult = { kind: "unavailable", reason: "network" };
  for (let tryNo = 0; tryNo < VERIFY_TRIES; tryNo++) {
    if (tryNo > 0) await (deps.sleep ?? wait)(RETRY_DELAYS_MS[tryNo - 1] ?? 1000);
    result = await verifyPayment(deps.gateway, paymentId, deps.transport);
    if (result.kind !== "unavailable") return result;
  }
  return result;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Verifies a payment and records what was observed. With `attemptId`, for
 * that attempt; without, the database finds it (payment id, or the order
 * reference the gateway echoes). Returns the database's outcome, or why
 * nothing was observed.
 */
async function observe(deps: CheckoutDeps, paymentId: string, attemptId: string | null): Promise<{ status: string; orderId: string | null }> {
  const result = await verifyWithRetry(deps, paymentId);
  if (result.kind !== "observed") {
    if (attemptId) await deps.db.rpc("note_pro_check", { p_attempt: attemptId, p_result: result.kind });
    return { status: result.kind, orderId: null };
  }
  const { data, error } = await deps.db.rpc("record_pro_observation", {
    p_attempt: attemptId,
    p_payment_id: result.paymentId,
    p_status: result.status,
    p_provider_status: result.providerStatus,
    p_amount: result.amountMinor,
    p_currency: result.currency,
    p_reference: result.reference,
  });
  // Not recorded: "error", never mistaken for a payment outcome, so a webhook stays queued.
  if (error) return { status: "error", orderId: null };
  const recorded = data as { status: string; order_id: string | null };
  if (recorded.status === "verified" && recorded.order_id) {
    // A failed finalization leaves the order verified for the next run.
    const finalized = await deps.db.rpc("finalize_pro_order", { p_order: recorded.order_id });
    if (!finalized.error) return { status: (finalized.data as { status: string }).status, orderId: recorded.order_id };
  }
  return { status: recorded.status, orderId: recorded.order_id };
}

export interface CheckRun {
  checked: number;
  finalized: number;
}

/** Claims due checks (one Household's, or everyone's), verifies each, then finalizes verified orders. */
async function runChecks(deps: CheckoutDeps, householdId: string | null, limit: number): Promise<CheckRun> {
  const run: CheckRun = { checked: 0, finalized: 0 };
  const { data, error } = await deps.db.rpc("claim_pro_checks", { p_household: householdId, p_limit: limit });
  if (error) return run;
  const claimed = data as { checks: { attempt_id: string; payment_id: string }[]; finalize: string[] };
  for (const check of claimed.checks) {
    run.checked += 1;
    if ((await observe(deps, check.payment_id, check.attempt_id)).status === "finalized") run.finalized += 1;
  }
  // Verified but not finalized yet (a failed or interrupted finalization).
  for (const orderId of claimed.finalize) {
    const finalized = await deps.db.rpc("finalize_pro_order", { p_order: orderId });
    if (!finalized.error && (finalized.data as { status: string }).status === "finalized") run.finalized += 1;
  }
  return run;
}

/**
 * A Member's "Refresh status", or coming back from checkout: checks the
 * Household's open payments now. The caller has checked that the signed-in
 * Account can see the Household.
 */
export function refreshPurchase(deps: CheckoutDeps, householdId: string): Promise<CheckRun> {
  return runChecks(deps, householdId, 5);
}

export interface WebhookResponse {
  status: number;
  body: { ok: boolean; duplicate?: boolean; error?: string };
}

/**
 * A MockGateway webhook delivery. Authenticates the raw body, stores the
 * event durably before acknowledging, ignores repeats, and treats the payload
 * as a hint only: the payment is verified with the gateway before anything
 * changes. 503 while webhooks are off (no secret configured).
 */
export async function handleWebhook(deps: CheckoutDeps, headers: Headers, rawBody: string): Promise<WebhookResponse> {
  const auth = authenticateWebhook(deps.gateway, headers, rawBody);
  if (auth.kind === "disabled") return { status: 503, body: { ok: false, error: "webhooks_disabled" } };
  if (auth.kind === "rejected") return { status: 401, body: { ok: false, error: "unauthorized" } };

  const stored = await deps.db.rpc("record_pro_webhook_event", {
    p_dedupe_key: auth.dedupeKey,
    p_event_id: auth.eventId,
    p_delivery_id: auth.deliveryId,
    p_payment_id_hint: auth.paymentIdHint,
  });
  // Not stored: let the gateway retry.
  if (stored.error) return { status: 500, body: { ok: false, error: "not_stored" } };
  const event = stored.data as { id: string; duplicate: boolean; processed: boolean };
  if (event.duplicate && event.processed) return { status: 200, body: { ok: true, duplicate: true } };

  // Stored: from here on the event is acknowledged whatever happens; the
  // scheduled reconcile retries an event left unprocessed.
  try {
    await processEvent(deps, event.id, auth.paymentIdHint);
  } catch {
    // Kept for the reconcile.
  }
  return { status: 200, body: { ok: true, duplicate: event.duplicate } };
}

/**
 * Outcomes that may change on a later try: the gateway or the database
 * couldn't answer, the provider doesn't know the payment yet, or nothing here
 * matches it yet (e.g. the init's answer hasn't been recorded). The event
 * stays queued for the reconcile, which closes it after a bounded number of
 * tries (claim_pro_webhook_events).
 */
const RETRY_OUTCOMES: ReadonlySet<string> = new Set(["unavailable", "error", "not_found", "invalid_response", "unmatched", "disabled"]);

/** Whether a webhook event should stay queued for another try. */
export function webhookShouldRetry(outcome: string): boolean {
  return RETRY_OUTCOMES.has(outcome);
}

async function processEvent(deps: CheckoutDeps, eventId: string, paymentIdHint: string | null) {
  if (!paymentIdHint) {
    // Nothing to verify by: run a bounded round of the due payment checks now,
    // so a delivery still prompts verification; the scheduled reconcile covers the rest.
    await runChecks(deps, null, 5);
    await deps.db.rpc("finish_pro_webhook_event", { p_event: eventId, p_outcome: "no_hint" });
    return;
  }
  const outcome = await observe(deps, paymentIdHint, null);
  // Duplicate processing is harmless: every observation is applied
  // idempotently under the Household lock.
  if (webhookShouldRetry(outcome.status)) {
    await deps.db.rpc("defer_pro_webhook_event", { p_event: eventId, p_outcome: outcome.status });
    return;
  }
  await deps.db.rpc("finish_pro_webhook_event", { p_event: eventId, p_outcome: outcome.status });
}

export interface ReconcileRun extends CheckRun {
  events: number;
  /** Aggregate counts only (pro_purchase_metrics): no references, ids or payloads. */
  metrics: Record<string, unknown> | null;
}

/**
 * The scheduled reconcile, for missed or failed webhooks: retries stored
 * events, verifies attempts whose backoff is due (escalating those that never
 * resolve to review), finalizes verified orders, and reports counts.
 */
export async function reconcile(deps: CheckoutDeps, options: { limit?: number } = {}): Promise<ReconcileRun> {
  const limit = options.limit ?? 20;
  let events = 0;
  const claimed = await deps.db.rpc("claim_pro_webhook_events", { p_limit: limit });
  for (const event of (claimed.data ?? []) as { id: string; payment_id_hint: string | null }[]) {
    events += 1;
    await processEvent(deps, event.id, event.payment_id_hint);
  }
  const run = await runChecks(deps, null, limit);
  const metrics = await deps.db.rpc("pro_purchase_metrics");
  return { ...run, events, metrics: metrics.error ? null : (metrics.data as Record<string, unknown>) };
}
