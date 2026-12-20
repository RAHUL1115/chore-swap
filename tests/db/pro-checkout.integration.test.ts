/**
 * Household Pro checkout, verification, webhooks and finalization (spec 5,
 * S5-T4 #45): Testing Decisions bullets 2 (during checkout, the Payer leaving
 * and restore), 3 and 4, through the server checkout and webhook boundary
 * (lib/pro/checkout.ts) against the hosted database, with a controlled
 * gateway (tests/helpers/fake-gateway.ts) instead of the live MockGateway.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: checkout and finalization").
 */
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { adminClient, createTestAccount, deleteTestAccounts, type TestAccount } from "../helpers/supabase";
import { grantPro } from "../helpers/pro";
import { CONTRACT_WITH_REFERENCE, enabledGateway, FakeGateway, WEBHOOK_SECRET } from "../helpers/fake-gateway";
import { beginCheckout, handleWebhook, reconcile, refreshPurchase, type CheckoutDeps } from "@/lib/pro/checkout";
import type { GatewayContract } from "@/lib/payments/mockgateway/contract";

const createdHouseholds: string[] = [];

interface Housemate {
  account: TestAccount;
  member: string;
}

interface Share {
  member_id: string;
  amount: number;
}

interface Order {
  id: string;
  reference: string;
  status: string;
  purchaser_id: string;
  review_reason: string | null;
  review_resolvable: boolean;
  review_participants?: string[];
  review_keepable?: boolean;
  replaceable?: boolean;
  failure_reason: string | null;
  expense_id: string | null;
  shares: Share[];
  attempts: { attempt_no: number; status: string }[];
}

interface Status {
  pro: boolean;
  checkout: string;
  order: Order | null;
  preview: { roster_version: string; shares: Share[] } | null;
  history: Order[];
}

async function memberId(account: TestAccount, household: string): Promise<string> {
  const { data, error } = await adminClient()
    .from("members")
    .select("id")
    .eq("household_id", household)
    .eq("account_id", account.id)
    .single();
  expect(error).toBeNull();
  return data!.id;
}

async function join(household: string, inviter: Housemate, account: TestAccount): Promise<Housemate> {
  const invite = await inviter.account.client.rpc("create_invite", { p_actor: inviter.member, p_email: account.email });
  expect(invite.error).toBeNull();
  const joined = await account.client.rpc("accept_invite", { p_token: (invite.data as { token: string }).token });
  expect(joined.error).toBeNull();
  return { account, member: await memberId(account, household) };
}

// One Account per person, reused across Households, to stay within Auth's rate limits.
const pool = new Map<string, TestAccount>();
async function person(name: string): Promise<TestAccount> {
  if (!pool.has(name)) pool.set(name, await createTestAccount(name));
  return pool.get(name)!;
}

async function household(name: string, names: string[]): Promise<{ id: string; people: Housemate[] }> {
  const accounts: TestAccount[] = [];
  for (const n of names) accounts.push(await person(n));
  const { data: id, error } = await accounts[0].client.rpc("create_household", { p_name: name });
  expect(error).toBeNull();
  createdHouseholds.push(id as string);
  const people: Housemate[] = [{ account: accounts[0], member: await memberId(accounts[0], id as string) }];
  for (const account of accounts.slice(1)) people.push(await join(id as string, people[0], account));
  return { id: id as string, people };
}

async function status(who: Housemate, household: string): Promise<Status> {
  const { data, error } = await who.account.client.rpc("pro_purchase_status", { p_household: household });
  expect(error).toBeNull();
  return data as Status;
}

/** The purchaser confirms the default equal split. */
async function confirmEqual(who: Housemate, household: string): Promise<Order> {
  const s = await status(who, household);
  const { data, error } = await who.account.client.rpc("confirm_pro_purchase", {
    p_actor: who.member,
    p_roster_version: s.preview!.roster_version,
    p_split: "equal",
    p_participants: s.preview!.shares.map((x) => x.member_id),
    p_amounts: null,
    p_household_agreed: true,
  });
  expect(error).toBeNull();
  return (data as { order: Order }).order;
}

function deps(gateway: FakeGateway, contract?: GatewayContract, options: Partial<CheckoutDeps> = {}): CheckoutDeps {
  return {
    db: adminClient(),
    gateway: enabledGateway(contract),
    newCheckout: true,
    transport: { fetch: gateway.fetch },
    sleep: async () => {},
    ...options,
  };
}

function begin(d: CheckoutDeps, who: Housemate, order: string) {
  return beginCheckout(d, { accountId: who.account.id, actorId: who.member, orderId: order });
}

/** Confirms the split and opens checkout; returns the order and the "provider's" payment. */
async function checkout(gateway: FakeGateway, d: CheckoutDeps, who: Housemate, household: string) {
  const order = await confirmEqual(who, household);
  const outcome = await begin(d, who, order.id);
  expect(outcome.kind).toBe("redirect");
  const payment = gateway.forReference(order.reference)!;
  expect(payment).toBeDefined();
  return { order, payment };
}

/** A Member's refresh, a little later: refreshes of one Household are throttled to one check per attempt every few seconds. */
async function refresh(d: CheckoutDeps, household: string) {
  await adminClient()
    .from("pro_payment_attempts")
    .update({ last_checked_at: new Date(Date.now() - 60_000).toISOString() })
    .eq("household_id", household);
  return refreshPurchase(d, household);
}

function webhook(d: CheckoutDeps, paymentId: string, headers: Record<string, string> = {}) {
  return handleWebhook(
    d,
    new Headers({ "x-chore-swap-webhook-secret": WEBHOOK_SECRET, "x-mockgateway-event-id": randomUUID(), ...headers }),
    JSON.stringify({ payment_id: paymentId, status: "paid" }),
  );
}

async function linkedRecords(household: string) {
  const db = adminClient();
  const [expenses, entitlements, activity] = await Promise.all([
    db.from("expenses").select("id, payer_id, total_minor, currency, pro_order_id, expense_shares(member_id, amount_minor)").eq("household_id", household).not("pro_order_id", "is", null),
    db.from("household_entitlements").select("source, purchase_id").eq("household_id", household),
    db.from("activity").select("kind").eq("household_id", household).eq("kind", "pro_purchase_finalized"),
  ]);
  return {
    expenses: (expenses.data ?? []) as {
      id: string;
      payer_id: string;
      total_minor: number;
      currency: string;
      pro_order_id: string;
      expense_shares: { member_id: string; amount_minor: number }[];
    }[],
    entitlements: entitlements.data ?? [],
    finalizedEntries: activity.data?.length ?? 0,
  };
}

async function openIssues(order: string): Promise<string[]> {
  const { data } = await adminClient().from("pro_payment_issues").select("kind").eq("order_id", order).is("resolved_at", null);
  return (data ?? []).map((r) => r.kind as string).sort();
}

function sharesOf(expense: { expense_shares: { member_id: string; amount_minor: number }[] }) {
  return Object.fromEntries(expense.expense_shares.map((s) => [s.member_id, s.amount_minor]));
}

afterAll(async () => {
  if (createdHouseholds.length) await adminClient().from("households").delete().in("id", createdHouseholds);
  await deleteTestAccounts();
});

describe("Checkout and finalization", () => {
  it("a verified paid result finalizes: one entitlement, one linked expense (Payer and snapshot), one Activity entry", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Five flat", ["Asha", "Bo", "Cy", "Di", "Ed"]);
    const payer = h.people[1];
    const { order, payment } = await checkout(gateway, d, payer, h.id);

    // Repeated clicks and closing the browser: the same checkout, never a second init.
    const again = await begin(d, payer, order.id);
    expect(again).toEqual({ kind: "redirect", url: `https://mockgateway.com/pg/pay/${payment.id}` });
    expect(gateway.initCalls).toBe(1);

    // Still pending at the provider: nothing unlocks.
    await refresh(d, h.id);
    expect((await status(h.people[0], h.id)).order).toMatchObject({ status: "pending" });

    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    const s = await status(h.people[3], h.id);
    expect(s.pro).toBe(true);
    expect(s.order).toBeNull();
    expect(s.history[0]).toMatchObject({ id: order.id, status: "finalized" });

    const records = await linkedRecords(h.id);
    expect(records.entitlements).toEqual([{ source: "purchase", purchase_id: order.id }]);
    expect(records.expenses).toHaveLength(1);
    expect(records.expenses[0]).toMatchObject({ payer_id: payer.member, total_minor: 30000, currency: "INR", pro_order_id: order.id });
    expect(sharesOf(records.expenses[0])).toEqual(Object.fromEntries(h.people.map((p) => [p.member, 6000])));
    expect(records.finalizedEntries).toBe(1);
    expect(s.history[0].expense_id).toBe(records.expenses[0].id);

    // A late duplicate notification and another refresh change nothing.
    expect((await webhook(d, payment.id)).status).toBe(200);
    await refresh(d, h.id);
    const after = await linkedRecords(h.id);
    expect(after.expenses).toHaveLength(1);
    expect(after.finalizedEntries).toBe(1);
  });

  it("authorization without capture never unlocks", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Authorized flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(payment.id, { status: "authorized" });
    await refresh(d, h.id);
    await webhook(d, payment.id);
    const s = await status(h.people[1], h.id);
    expect(s.pro).toBe(false);
    expect(s.order).toMatchObject({ id: order.id, status: "pending" });
    expect((await linkedRecords(h.id)).expenses).toHaveLength(0);
  });

  it("a wrong amount or currency is held for review, never finalized", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const amount = await household("Amount flat", ["Asha", "Bo"]);
    const a = await checkout(gateway, d, amount.people[0], amount.id);
    gateway.set(a.payment.id, { status: "captured", amount: 100 });
    await refresh(d, amount.id);
    const s = await status(amount.people[1], amount.id);
    expect(s.pro).toBe(false);
    expect(s.order).toMatchObject({ status: "review_required", review_reason: "amount_mismatch", review_resolvable: false });
    expect(await openIssues(a.order.id)).toEqual(["amount_mismatch"]);
    expect(s.checkout).toBe("under_review");

    const currency = await household("Currency flat", ["Asha", "Bo"]);
    const c = await checkout(gateway, d, currency.people[0], currency.id);
    gateway.set(c.payment.id, { status: "captured", currency: "USD" });
    await refresh(d, currency.id);
    expect((await status(currency.people[0], currency.id)).order).toMatchObject({ status: "review_required", review_reason: "currency_mismatch" });
    expect((await linkedRecords(currency.id)).expenses).toHaveLength(0);
  });

  it("conflicting payment ids are flagged for review", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Conflict flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(payment.id, { status: "captured", reportedId: randomUUID() });
    await refresh(d, h.id);
    expect((await status(h.people[0], h.id)).order).toMatchObject({ status: "review_required", review_reason: "payment_id_conflict" });
    expect(await openIssues(order.id)).toEqual(["payment_id_conflict"]);
    expect((await status(h.people[0], h.id)).pro).toBe(false);
  });

  it("failure and cancellation end the purchase; a late success is held for review", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Failed flat", ["Asha", "Bo"]);
    const failed = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(failed.payment.id, { status: "failed" });
    await refresh(d, h.id);
    let s = await status(h.people[1], h.id);
    expect(s.order).toBeNull();
    expect(s.history[0]).toMatchObject({ id: failed.order.id, status: "failed", failure_reason: "payment_failed" });
    expect(s.checkout).toBe("available");

    // Late success: the provider now says paid. Held for review, never finalized by itself.
    gateway.set(failed.payment.id, { status: "captured" });
    await webhook(d, failed.payment.id);
    s = await status(h.people[1], h.id);
    expect(s.pro).toBe(false);
    expect(s.order).toMatchObject({ id: failed.order.id, status: "review_required", review_reason: "late_success" });
    expect(s.checkout).toBe("under_review");

    const c = await household("Cancelled flat", ["Asha", "Bo"]);
    const cancelled = await checkout(gateway, d, c.people[1], c.id);
    gateway.set(cancelled.payment.id, { status: "cancelled" });
    await webhook(d, cancelled.payment.id);
    expect((await status(c.people[0], c.id)).history[0]).toMatchObject({ status: "failed", failure_reason: "payment_cancelled" });
  });

  it("a stale status can't undo finalization", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Stale flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(payment.id, { status: "captured" });
    await webhook(d, payment.id);
    expect((await status(h.people[0], h.id)).history[0]).toMatchObject({ id: order.id, status: "finalized" });

    const { data: attempt } = await adminClient().from("pro_payment_attempts").select("id").eq("order_id", order.id).single();
    for (const stale of ["pending", "failed", "cancelled", "authorized"]) {
      const { data, error } = await adminClient().rpc("record_pro_observation", {
        p_attempt: attempt!.id, p_payment_id: payment.id, p_status: stale, p_provider_status: stale,
        p_amount: 30000, p_currency: "INR", p_reference: null,
      });
      expect(error).toBeNull();
      expect((data as { status: string }).status).toBe("ignored");
    }
    const s = await status(h.people[1], h.id);
    expect(s.pro).toBe(true);
    expect(s.history[0].status).toBe("finalized");
  });

  it("a timeout after the provider created the payment never starts a second one, and recovers by reference", async () => {
    const gateway = new FakeGateway();
    gateway.init = "timeout_after_create";
    const d = deps(gateway, CONTRACT_WITH_REFERENCE);
    const h = await household("Timeout flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "pending", detail: "uncertain" });
    // Coming back (browser closed, retried): no second init.
    gateway.init = "create";
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "pending", detail: "uncertain" });
    expect(gateway.initCalls).toBe(1);

    const payment = gateway.forReference(order.reference)!;
    gateway.set(payment.id, { status: "captured" });
    await webhook(d, payment.id);
    expect((await status(h.people[1], h.id)).pro).toBe(true);
    expect((await linkedRecords(h.id)).expenses).toHaveLength(1);
  });

  it("an uncertain checkout with no payment id goes to review after a day", async () => {
    const gateway = new FakeGateway();
    gateway.init = "server_error";
    const d = deps(gateway);
    const h = await household("Unknown flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "pending", detail: "uncertain" });
    await adminClient()
      .from("pro_payment_attempts")
      .update({ init_sent_at: new Date(Date.now() - 25 * 3600_000).toISOString() })
      .eq("order_id", order.id);
    await refresh(d, h.id);
    expect((await status(h.people[1], h.id)).order).toMatchObject({ status: "review_required", review_reason: "unverifiable_attempt" });
  });

  it("an init the gateway refused fails the order, and a new purchase may start", async () => {
    const gateway = new FakeGateway();
    gateway.init = "reject";
    const d = deps(gateway);
    const h = await household("Refused flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "failed" });
    const s = await status(h.people[0], h.id);
    expect(s.history[0]).toMatchObject({ id: order.id, status: "failed", failure_reason: "checkout_rejected" });
    expect(s.checkout).toBe("available");
  });

  it("a missed notification is reconciled on schedule; verify retries are bounded", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Missed flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(payment.id, { status: "captured" });
    gateway.verifyFailures = 2;
    await adminClient().from("pro_payment_attempts").update({ next_check_at: new Date(Date.now() - 1000).toISOString() }).eq("order_id", order.id);
    const run = await reconcile(d, { limit: 100 });
    expect(run.finalized).toBeGreaterThanOrEqual(1);
    expect((await status(h.people[1], h.id)).pro).toBe(true);
    expect(run.metrics).toHaveProperty("orders");
    expect(JSON.stringify(run.metrics)).not.toContain(order.reference);

    // A gateway that stays down: three tries, then it waits for the next run.
    const down = await household("Down flat", ["Asha", "Bo"]);
    const second = await checkout(gateway, d, down.people[0], down.id);
    gateway.verifyFailures = 100;
    const before = gateway.verifyCalls;
    await refresh(d, down.id);
    expect(gateway.verifyCalls - before).toBe(3);
    expect((await status(down.people[0], down.id)).order).toMatchObject({ id: second.order.id, status: "pending" });
  });

  it("racing refreshes and duplicate webhooks yield exactly one entitlement and one expense", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Race flat", ["Asha", "Bo", "Cy"]);
    const { payment } = await checkout(gateway, d, h.people[2], h.id);
    gateway.set(payment.id, { status: "captured" });
    const eventId = randomUUID();
    await Promise.all([
      refresh(d, h.id),
      refresh({ ...d, db: adminClient() }, h.id),
      webhook(d, payment.id, { "x-mockgateway-event-id": eventId }),
      webhook({ ...d, db: adminClient() }, payment.id, { "x-mockgateway-event-id": eventId }),
      webhook(d, payment.id),
    ]);
    const records = await linkedRecords(h.id);
    expect(records.expenses).toHaveLength(1);
    expect(records.entitlements).toHaveLength(1);
    expect(records.finalizedEntries).toBe(1);
    expect(records.expenses[0].payer_id).toBe(h.people[2].member);
  });

  it("a failure between the writes rolls everything back, and a retry finalizes once", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Retry flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    const db = adminClient();
    const { data: attempt } = await db.from("pro_payment_attempts").select("id").eq("order_id", order.id).single();
    const observed = await db.rpc("record_pro_observation", {
      p_attempt: attempt!.id, p_payment_id: payment.id, p_status: "paid", p_provider_status: "paid",
      p_amount: 30000, p_currency: "INR", p_reference: null,
    });
    expect((observed.data as { status: string }).status).toBe("verified");

    // Inject a failure between the writes: the entitlement goes in first, then
    // the linked expense, which collides with a stray row linked to the order.
    const stray = await db
      .from("expenses")
      .insert({
        household_id: h.id, payer_id: h.people[1].member, currency: "INR", total_minor: 1, category: "other",
        description: "Stray", spent_on: new Date().toISOString().slice(0, 10), split: "equal", pro_order_id: order.id,
      })
      .select("id")
      .single();
    expect(stray.error).toBeNull();
    const failed = await db.rpc("finalize_pro_order", { p_order: order.id });
    expect(failed.error).not.toBeNull();
    expect((await linkedRecords(h.id)).entitlements).toHaveLength(0);
    expect((await status(h.people[0], h.id)).order).toMatchObject({ status: "verified" });
    await db.from("expenses").delete().eq("id", stray.data!.id);

    // The next refresh (or reconcile) finalizes the verified order; another changes nothing.
    await refresh(d, h.id);
    await refresh(d, h.id);
    const records = await linkedRecords(h.id);
    expect(records.expenses).toHaveLength(1);
    expect(records.entitlements).toHaveLength(1);
    expect(records.finalizedEntries).toBe(1);
  });

  it("with the new-checkout switch off, nothing is sent and the order stays initiated", async () => {
    const gateway = new FakeGateway();
    const h = await household("Switch flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    expect(await begin(deps(gateway, undefined, { newCheckout: false }), h.people[0], order.id)).toEqual({
      kind: "unavailable",
      reason: "checkout_disabled",
    });
    expect(gateway.initCalls).toBe(0);
    expect((await status(h.people[0], h.id)).order).toMatchObject({ id: order.id, status: "initiated", attempts: [] });
  });
});

describe("Webhooks", () => {
  it("refuses missing or wrong credentials and is off without a webhook secret", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const body = JSON.stringify({ payment_id: "x" });
    expect((await handleWebhook(d, new Headers(), body)).status).toBe(401);
    expect((await handleWebhook(d, new Headers({ "x-chore-swap-webhook-secret": "wrong-secret-0123456789abcdefghijklmn" }), body)).status).toBe(401);
    const off = { ...d, gateway: enabledGateway(undefined, "") };
    expect((await handleWebhook(off, new Headers({ "x-chore-swap-webhook-secret": WEBHOOK_SECRET }), body)).status).toBe(503);
  });

  it("stores each event once before acknowledging and dedupes retries", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const eventId = randomUUID();
    const first = await webhook(d, randomUUID(), { "x-mockgateway-event-id": eventId });
    const retry = await webhook(d, randomUUID(), { "x-mockgateway-event-id": eventId });
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    const { data } = await adminClient().from("pro_webhook_events").select("deliveries, processed_at, outcome").eq("dedupe_key", `event:${eventId}`);
    expect(data).toHaveLength(1);
    expect(data![0].deliveries).toBe(2);
    // The provider doesn't know that payment (yet): kept for the reconcile to retry, a bounded number of times.
    expect(data![0]).toMatchObject({ processed_at: null, outcome: "not_found" });
    await adminClient().from("pro_webhook_events").delete().eq("dedupe_key", `event:${eventId}`);
  });
});

describe("Membership changes during checkout", () => {
  it("a joiner during checkout owes nothing: the confirmed snapshot is used", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Joiner flat", ["Asha", "Bo"]);
    const { payment } = await checkout(gateway, d, h.people[0], h.id);
    const late = await join(h.id, h.people[0], await person("Cy"));
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    const [expense] = (await linkedRecords(h.id)).expenses;
    expect(sharesOf(expense)).toEqual({ [h.people[0].member]: 15000, [h.people[1].member]: 15000 });
    expect(sharesOf(expense)[late.member]).toBeUndefined();
    expect((await status(late, h.id)).pro).toBe(true);
  });

  it("a Member leaving during checkout holds the verified payment for the purchaser's revised split", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Leaver flat", ["Asha", "Bo", "Cy"]);
    const [payer, stays, leaves] = h.people;
    const { order, payment } = await checkout(gateway, d, payer, h.id);
    expect((await leaves.account.client.rpc("leave_household", { p_actor: leaves.member })).error).toBeNull();
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    let s = await status(payer, h.id);
    expect(s.pro).toBe(false);
    expect(s.order).toMatchObject({ id: order.id, status: "review_required", review_reason: "member_left", review_resolvable: true });
    expect(s.checkout).toBe("under_review");
    expect((await linkedRecords(h.id)).expenses).toHaveLength(0);

    // Nobody else resolves it; the snapshot can't be kept; a Former Member can't be given a Share.
    const resolve = (who: Housemate, args: Record<string, unknown>) =>
      who.account.client.rpc("resolve_pro_review", { p_actor: who.member, p_order: order.id, ...args });
    expect((await resolve(stays, {})).error?.message).toBe("not_purchaser");
    expect((await resolve(payer, {})).error?.message).toBe("invalid_participant");
    expect(
      (await resolve(payer, { p_split: "exact", p_participants: [payer.member, leaves.member], p_amounts: [15000, 15000] })).error?.message,
    ).toBe("invalid_participant");

    const done = await resolve(payer, { p_split: "exact", p_participants: [payer.member, stays.member], p_amounts: [20000, 10000] });
    expect(done.error).toBeNull();
    s = await status(stays, h.id);
    expect(s.pro).toBe(true);
    const [expense] = (await linkedRecords(h.id)).expenses;
    expect(sharesOf(expense)).toEqual({ [payer.member]: 20000, [stays.member]: 10000 });
  });

  it("the Payer leaving during checkout, rejoining, and leaving again with archive and restore: Pro stays", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Payer flat", ["Asha", "Bo"]);
    const [other, payer] = h.people;
    const { order, payment } = await checkout(gateway, d, payer, h.id);
    expect((await payer.account.client.rpc("leave_household", { p_actor: payer.member })).error).toBeNull();
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    expect((await status(other, h.id)).order).toMatchObject({ status: "review_required", review_reason: "purchaser_left" });

    // Back in, the purchaser keeps the confirmed split.
    await join(h.id, other, payer.account);
    const kept = await payer.account.client.rpc("resolve_pro_review", { p_actor: payer.member, p_order: order.id });
    expect(kept.error).toBeNull();
    const [expense] = (await linkedRecords(h.id)).expenses;
    expect(expense.payer_id).toBe(payer.member);
    expect(sharesOf(expense)).toEqual({ [other.member]: 15000, [payer.member]: 15000 });

    // The Payer leaves; then the last Member leaves (archived) and restores it.
    expect((await payer.account.client.rpc("leave_household", { p_actor: payer.member })).error).toBeNull();
    expect((await status(other, h.id)).pro).toBe(true);
    expect((await other.account.client.rpc("leave_household", { p_actor: other.member })).error).toBeNull();
    expect((await other.account.client.rpc("restore_household", { p_household: h.id })).error).toBeNull();
    expect((await status(other, h.id)).pro).toBe(true);
  });

  it("an archive during checkout holds the payment until the Household is restored", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Solo flat", ["Asha"]);
    const [payer] = h.people;
    const { order, payment } = await checkout(gateway, d, payer, h.id);
    expect((await payer.account.client.rpc("leave_household", { p_actor: payer.member })).error).toBeNull();
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    expect((await restoreAndStatus(payer, h.id)).order).toMatchObject({ id: order.id, status: "review_required", review_reason: "household_archived" });
    const done = await payer.account.client.rpc("resolve_pro_review", { p_actor: payer.member, p_order: order.id });
    expect(done.error).toBeNull();
    expect((await status(payer, h.id)).pro).toBe(true);
  });
});

async function restoreAndStatus(who: Housemate, household: string): Promise<Status> {
  expect((await who.account.client.rpc("restore_household", { p_household: household })).error).toBeNull();
  return status(who, household);
}

describe("Direct requests", () => {
  it("the browser can't begin checkout, record results or finalize", async () => {
    const h = await household("Forged flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    const client = h.people[0].account.client;
    for (const [fn, args] of [
      ["begin_pro_checkout", { p_account: h.people[0].account.id, p_actor: h.people[0].member, p_order: order.id }],
      ["record_pro_observation", { p_attempt: null, p_payment_id: "x", p_status: "paid", p_provider_status: "paid", p_amount: 30000, p_currency: "INR", p_reference: order.reference }],
      ["finalize_pro_order", { p_order: order.id }],
      ["claim_pro_checks", { p_household: h.id, p_limit: 1 }],
      ["record_pro_webhook_event", { p_dedupe_key: "event:forged", p_event_id: null, p_delivery_id: null, p_payment_id_hint: null }],
      ["pro_purchase_metrics", {}],
    ] as const) {
      const { error } = await client.rpc(fn, args);
      expect(error, fn).not.toBeNull();
    }
    const { data } = await client.from("pro_payment_issues").select("id");
    expect(data ?? []).toEqual([]);
  });

  it("begin acts only for the verified Account's own Member, and only the purchaser", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Account flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    expect(await beginCheckout(d, { accountId: h.people[1].account.id, actorId: h.people[0].member, orderId: order.id })).toEqual({
      kind: "error",
      code: "not_allowed",
    });
    expect(await begin(d, h.people[1], order.id)).toEqual({ kind: "error", code: "not_purchaser" });
    expect(gateway.initCalls).toBe(0);
  });

  it("an already-Pro Household can't check out", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Fixture flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    await grantPro(h.id);
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "unavailable", reason: "already_pro" });
    expect(gateway.initCalls).toBe(0);
  });
});

describe("Edge cases found in review", () => {
  async function attemptOf(order: string) {
    const { data } = await adminClient().from("pro_payment_attempts").select("*").eq("order_id", order).single();
    return data as { id: string; check_count: number; checkout_url: string | null; provider_payment_id: string | null };
  }

  it("a refunded payment can never grant Pro, even when the last issue is closed differently", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Refund flat", ["Asha", "Bo", "Cy"]);
    const [payer, , leaves] = h.people;
    const { order, payment } = await checkout(gateway, d, payer, h.id);
    expect((await leaves.account.client.rpc("leave_household", { p_actor: leaves.member })).error).toBeNull();
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    expect(await openIssues(order.id)).toEqual(["member_left"]);
    // An operator-level issue about the same payment (arranged directly), refunded out of band.
    const db = adminClient();
    const dup = await db
      .from("pro_payment_issues")
      .insert({ household_id: h.id, order_id: order.id, kind: "verification_exhausted", provider_payment_id: payment.id })
      .select("id")
      .single();
    const refunded = await db.rpc("resolve_pro_issue", { p_issue: dup.data!.id, p_operator: "ops", p_resolution: "refunded", p_note: "returned the payment" });
    expect(refunded.error).toBeNull();
    // A replay with another disposition changes nothing.
    const replay = await db.rpc("resolve_pro_issue", { p_issue: dup.data!.id, p_operator: "ops", p_resolution: "reconciled", p_note: "replayed" });
    expect(replay.error).toBeNull();
    expect((await db.from("pro_payment_issues").select("resolution").eq("id", dup.data!.id).single()).data!.resolution).toBe("refunded");
    // The purchaser can't finalize a refunded payment.
    expect((await payer.account.client.rpc("resolve_pro_review", { p_actor: payer.member, p_order: order.id })).error?.message).toBe(
      "needs_manual_review",
    );
    const { data: left } = await db.from("pro_payment_issues").select("id").eq("order_id", order.id).is("resolved_at", null);
    await db.rpc("resolve_pro_issue", { p_issue: left![0].id, p_operator: "ops", p_resolution: "dismissed", p_note: "refunded instead" });
    const s = await status(payer, h.id);
    expect(s.pro).toBe(false);
    expect(s.history[0]).toMatchObject({ id: order.id, status: "failed", failure_reason: "refunded" });
    // The pre-refund paid result, seen again, doesn't reopen it.
    await webhook(d, payment.id);
    expect((await status(payer, h.id)).history[0]).toMatchObject({ status: "failed" });
  });

  it("a second paid payment for the same order reference is flagged, not dropped", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway, CONTRACT_WITH_REFERENCE);
    const h = await household("Second flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(payment.id, { status: "captured" });
    await webhook(d, payment.id);
    expect((await status(h.people[0], h.id)).pro).toBe(true);
    const second = gateway.add({ reference: order.reference, status: "captured", amount: 30000, currency: "INR" });
    await webhook(d, second.id);
    expect(await openIssues(order.id)).toEqual(["payment_id_conflict"]);
    expect((await status(h.people[0], h.id)).history[0].status).toBe("finalized");
    expect((await linkedRecords(h.id)).expenses).toHaveLength(1);

    // Refunding the second payment leaves the first one's evidence alone, and
    // seeing the second payment again doesn't raise it again.
    const db = adminClient();
    const { data: issue } = await db.from("pro_payment_issues").select("id").eq("order_id", order.id).is("resolved_at", null).single();
    await db.rpc("resolve_pro_issue", { p_issue: issue!.id, p_operator: "ops", p_resolution: "refunded", p_note: "second payment returned" });
    const { data: attempt } = await db.from("pro_payment_attempts").select("refunded_at").eq("order_id", order.id).single();
    expect(attempt!.refunded_at).toBeNull();
    await webhook(d, second.id);
    expect(await openIssues(order.id)).toEqual([]);
    expect((await status(h.people[0], h.id)).pro).toBe(true);
  });

  it("a reconciled late success is finalized once no other purchase is under way", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Late flat", ["Asha", "Bo"]);
    const first = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(first.payment.id, { status: "failed" });
    await refresh(d, h.id);
    const next = await confirmEqual(h.people[1], h.id);
    gateway.set(first.payment.id, { status: "captured" });
    await webhook(d, first.payment.id);
    expect(await openIssues(first.order.id)).toEqual(["late_success"]);
    expect((await status(h.people[0], h.id)).history.find((o) => o.id === first.order.id)!.status).toBe("failed");

    const db = adminClient();
    const { data: issue } = await db.from("pro_payment_issues").select("id").eq("order_id", first.order.id).is("resolved_at", null).single();
    const early = await db.rpc("resolve_pro_issue", { p_issue: issue!.id, p_operator: "ops", p_resolution: "reconciled", p_note: "payment is good" });
    expect(early.error?.message).toBe("other_purchase_unresolved");
    expect((await h.people[1].account.client.rpc("cancel_pro_order", { p_actor: h.people[1].member, p_order: next.id })).error).toBeNull();
    const done = await db.rpc("resolve_pro_issue", { p_issue: issue!.id, p_operator: "ops", p_resolution: "reconciled", p_note: "payment is good" });
    expect(done.data).toMatchObject({ status: "finalized" });
    const records = await linkedRecords(h.id);
    expect(records.expenses).toHaveLength(1);
    expect(records.expenses[0].payer_id).toBe(h.people[0].member);
  });

  it("a webhook that beats the init answer doesn't lose the checkout page", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway, CONTRACT_WITH_REFERENCE);
    const h = await household("Early flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    const begun = await adminClient().rpc("begin_pro_checkout", { p_account: h.people[0].account.id, p_actor: h.people[0].member, p_order: order.id });
    const attempt = (begun.data as { attempt: { id: string } }).attempt;
    await adminClient().rpc("claim_pro_init", { p_attempt: attempt.id });
    const payment = gateway.add({ reference: order.reference, status: "pending", amount: 30000, currency: "INR" });
    await webhook(d, payment.id);
    const recorded = await adminClient().rpc("record_pro_init", {
      p_attempt: attempt.id, p_kind: "created", p_payment_id: payment.id, p_checkout_url: `https://mockgateway.com/pg/pay/${payment.id}`,
    });
    expect(recorded.data).toMatchObject({ status: "pending", checkout_url: `https://mockgateway.com/pg/pay/${payment.id}` });
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "redirect", url: `https://mockgateway.com/pg/pay/${payment.id}` });
  });

  it("Members refreshing don't use up the automatic verification budget", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Busy flat", ["Asha", "Bo"]);
    const { order } = await checkout(gateway, d, h.people[0], h.id);
    for (let i = 0; i < 3; i++) await refresh(d, h.id);
    expect((await attemptOf(order.id)).check_count).toBe(0);
    expect((await status(h.people[0], h.id)).order).toMatchObject({ status: "pending" });
  });

  it("closing a review with no payment seen never strands the order", async () => {
    const gateway = new FakeGateway();
    gateway.init = "server_error";
    const d = deps(gateway);
    const h = await household("Strand flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    await begin(d, h.people[0], order.id);
    await adminClient().from("pro_payment_attempts").update({ init_sent_at: new Date(Date.now() - 25 * 3600_000).toISOString() }).eq("order_id", order.id);
    await refresh(d, h.id);
    const { data: issues } = await adminClient().from("pro_payment_issues").select("id").eq("order_id", order.id).is("resolved_at", null);
    expect(issues).toHaveLength(1);
    // The operator confirmed with the provider that no payment exists.
    await adminClient().rpc("resolve_pro_issue", { p_issue: issues![0].id, p_operator: "ops", p_resolution: "dismissed", p_note: "no payment at the provider" });
    const s = await status(h.people[0], h.id);
    expect(s.history[0]).toMatchObject({ id: order.id, status: "failed", failure_reason: "payment_failed" });
    expect(s.checkout).toBe("available");

    // Verification that ran out of time, dismissed: checking resumes.
    const g2 = new FakeGateway();
    const d2 = deps(g2);
    const slow = await household("Slow flat", ["Asha", "Bo"]);
    const second = await checkout(g2, d2, slow.people[0], slow.id);
    const longAgo = new Date(Date.now() - 49 * 3600_000).toISOString();
    await adminClient().from("pro_payment_attempts").update({ init_sent_at: longAgo, verify_window_from: longAgo }).eq("order_id", second.order.id);
    await refresh(d2, slow.id);
    expect(await openIssues(second.order.id)).toEqual(["verification_exhausted"]);
    const { data: open } = await adminClient().from("pro_payment_issues").select("id").eq("order_id", second.order.id).is("resolved_at", null);
    await adminClient().rpc("resolve_pro_issue", { p_issue: open![0].id, p_operator: "ops", p_resolution: "dismissed", p_note: "keep checking" });
    expect((await status(slow.people[0], slow.id)).order).toMatchObject({ status: "pending", review_reason: null });
    g2.set(second.payment.id, { status: "captured" });
    await refresh(d2, slow.id);
    expect((await status(slow.people[0], slow.id)).pro).toBe(true);
  });
});

describe("Spec 5 review fixes", () => {
  async function attemptRow(order: string) {
    const { data } = await adminClient().from("pro_payment_attempts").select("*").eq("order_id", order).single();
    return data as { id: string; status: string; check_count: number; last_checked_at: string | null; init_sent_at: string | null };
  }

  it("the currency can't change while a payment is under way, and finalization rechecks it", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Currency race flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    const change = await h.people[1].account.client.rpc("set_household_currency", { p_actor: h.people[1].member, p_currency: "USD" });
    expect(change.error?.message).toBe("purchase_in_progress");

    // Even if the currency changed anyway, the INR expense is never added to a USD Household.
    await adminClient().from("households").update({ currency: "USD" }).eq("id", h.id);
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    const s = await status(h.people[0], h.id);
    expect(s.pro).toBe(false);
    expect(s.order).toMatchObject({ id: order.id, status: "review_required", review_reason: "currency_changed", review_resolvable: false });
    expect((await linkedRecords(h.id)).expenses).toHaveLength(0);
    await adminClient().from("households").update({ currency: "INR" }).eq("id", h.id);
  });

  it("a dismissed mismatch seen again doesn't strand a payment that later verifies", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Replay flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(payment.id, { status: "pending", amount: 100 });
    await refresh(d, h.id);
    expect(await openIssues(order.id)).toEqual(["amount_mismatch"]);
    const db = adminClient();
    const { data: issue } = await db.from("pro_payment_issues").select("id").eq("order_id", order.id).is("resolved_at", null).single();
    await db.rpc("resolve_pro_issue", { p_issue: issue!.id, p_operator: "ops", p_resolution: "dismissed", p_note: "display glitch" });
    expect((await status(h.people[0], h.id)).order).toMatchObject({ status: "pending" });

    // The same mismatch again: already handled, nothing changes.
    await refresh(d, h.id);
    expect((await attemptRow(order.id)).status).toBe("pending");
    // Then the payment completes with the right amount.
    gateway.set(payment.id, { status: "captured", amount: 30000 });
    await refresh(d, h.id);
    expect((await status(h.people[1], h.id)).pro).toBe(true);
    expect((await linkedRecords(h.id)).expenses).toHaveLength(1);
  });

  it("an abandoned checkout that was never sent can't be sent once the Household is no longer eligible", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Abandoned flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    // The request died after the attempt was created, before the gateway call.
    const begun = await adminClient().rpc("begin_pro_checkout", { p_account: h.people[0].account.id, p_actor: h.people[0].member, p_order: order.id });
    expect((begun.data as { status: string }).status).toBe("started");
    await grantPro(h.id);
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "unavailable", reason: "already_pro" });
    expect(gateway.initCalls).toBe(0);
    const s = await status(h.people[0], h.id);
    expect(s.history.find((o) => o.id === order.id)).toMatchObject({ status: "failed", failure_reason: "checkout_not_sent" });
  });

  it("an unsent attempt is refused right before the gateway call, and a sent checkout page isn't handed out once archived", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Late archive flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    const begun = await adminClient().rpc("begin_pro_checkout", { p_account: h.people[0].account.id, p_actor: h.people[0].member, p_order: order.id });
    const attempt = (begun.data as { attempt: { id: string } }).attempt;
    await adminClient().from("households").update({ archived_at: new Date().toISOString() }).eq("id", h.id);
    const claim = await adminClient().rpc("claim_pro_init", { p_attempt: attempt.id });
    expect(claim.data).toMatchObject({ send: false });
    expect((await attemptRow(order.id)).init_sent_at).toBeNull();
    await adminClient().from("households").update({ archived_at: null }).eq("id", h.id);

    // A sent checkout: verification goes on, but the page isn't reopened while archived.
    const sent = await household("Sent archive flat", ["Asha", "Bo"]);
    const { order: second } = await checkout(gateway, d, sent.people[0], sent.id);
    await adminClient().from("households").update({ archived_at: new Date().toISOString() }).eq("id", sent.id);
    expect(await begin(d, sent.people[0], second.id)).toEqual({ kind: "unavailable", reason: "household_archived" });
    expect((await status(sent.people[0], sent.id)).order).toMatchObject({ id: second.id, status: "pending" });
    await adminClient().from("households").update({ archived_at: null }).eq("id", sent.id);
  });

  it("a webhook whose payment the provider can't find yet stays queued and recovers an init that gave no payment id", async () => {
    const gateway = new FakeGateway();
    gateway.init = "timeout_after_create";
    const d = deps(gateway, CONTRACT_WITH_REFERENCE);
    const h = await household("Queued flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "pending", detail: "uncertain" });
    const payment = gateway.forReference(order.reference)!;
    gateway.set(payment.id, { status: "captured" });
    gateway.verifyNotFound = 1;
    const eventId = randomUUID();
    expect((await webhook(d, payment.id, { "x-mockgateway-event-id": eventId })).status).toBe(200);
    const db = adminClient();
    const stored = await db.from("pro_webhook_events").select("id, processed_at, outcome").eq("dedupe_key", `event:${eventId}`).single();
    expect(stored.data).toMatchObject({ processed_at: null, outcome: "not_found" });
    expect((await status(h.people[0], h.id)).pro).toBe(false);

    // The reconcile retries it.
    await db.from("pro_webhook_events").update({ received_at: new Date(Date.now() - 120_000).toISOString() }).eq("id", stored.data!.id);
    await reconcile(d, { limit: 100 });
    expect((await status(h.people[1], h.id)).pro).toBe(true);
    const done = await db.from("pro_webhook_events").select("processed_at").eq("id", stored.data!.id).single();
    expect(done.data!.processed_at).not.toBeNull();
  });

  it("a webhook event out of tries is closed and counted, not retried for ever", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const db = adminClient();
    const key = `event:${randomUUID()}`;
    const inserted = await db
      .from("pro_webhook_events")
      .insert({ dedupe_key: key, payment_id_hint: randomUUID(), received_at: new Date(Date.now() - 3600_000).toISOString(), process_attempts: 10, outcome: "not_found" })
      .select("id")
      .single();
    expect(inserted.error).toBeNull();
    const run = await reconcile(d, { limit: 100 });
    const row = await db.from("pro_webhook_events").select("processed_at, outcome").eq("id", inserted.data!.id).single();
    expect(row.data).toMatchObject({ outcome: "exhausted:not_found" });
    expect(row.data!.processed_at).not.toBeNull();
    expect((run.metrics as { webhook_exhausted: number }).webhook_exhausted).toBeGreaterThanOrEqual(1);
    await db.from("pro_webhook_events").delete().eq("id", inserted.data!.id);
  });

  it("scheduled checks stop once an attempt's budget is used up", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Budget flat", ["Asha", "Bo"]);
    const { order } = await checkout(gateway, d, h.people[0], h.id);
    const db = adminClient();
    await db.from("pro_payment_attempts").update({ check_count: 12, next_check_at: new Date(Date.now() - 1000).toISOString() }).eq("order_id", order.id);
    await reconcile(d, { limit: 100 });
    expect(await openIssues(order.id)).toEqual(["verification_exhausted"]);
    const before = await attemptRow(order.id);
    await db.from("pro_payment_attempts").update({ next_check_at: new Date(Date.now() - 1000).toISOString() }).eq("order_id", order.id);
    await reconcile(d, { limit: 100 });
    const after = await attemptRow(order.id);
    expect(after.check_count).toBe(12);
    expect(after.last_checked_at).toBe(before.last_checked_at);
  });

  it("a departed purchaser's review is manual until they rejoin", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Gone payer flat", ["Asha", "Bo"]);
    const [other, payer] = h.people;
    const { order, payment } = await checkout(gateway, d, payer, h.id);
    expect((await payer.account.client.rpc("leave_household", { p_actor: payer.member })).error).toBeNull();
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    expect((await status(other, h.id)).order).toMatchObject({ id: order.id, review_reason: "purchaser_left", review_resolvable: false });
    await join(h.id, other, payer.account);
    expect((await status(other, h.id)).order).toMatchObject({ id: order.id, review_resolvable: true });
  });

  it("a zero-Share Member leaving doesn't hold the purchase, and owes nothing in it", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Zero flat", ["Asha", "Bo", "Cy"]);
    const [payer, stays, leaves] = h.people;
    const s0 = await status(payer, h.id);
    const ids = s0.preview!.shares.map((x) => x.member_id);
    const confirmed = await payer.account.client.rpc("confirm_pro_purchase", {
      p_actor: payer.member,
      p_roster_version: s0.preview!.roster_version,
      p_split: "exact",
      p_participants: ids,
      p_amounts: ids.map((id) => (id === leaves.member ? 0 : 15000)),
      p_household_agreed: true,
    });
    expect(confirmed.error).toBeNull();
    const order = (confirmed.data as { order: Order }).order;
    expect((await begin(d, payer, order.id)).kind).toBe("redirect");
    expect((await leaves.account.client.rpc("leave_household", { p_actor: leaves.member })).error).toBeNull();
    gateway.set(gateway.forReference(order.reference)!.id, { status: "captured" });
    await refresh(d, h.id);
    expect((await status(payer, h.id)).pro).toBe(true);
    const [expense] = (await linkedRecords(h.id)).expenses;
    expect(sharesOf(expense)).toEqual({ [payer.member]: 15000, [stays.member]: 15000 });
  });

  it("the review offers only Members who may share the cost: not one who left and rejoined", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Rejoin flat", ["Asha", "Bo", "Cy"]);
    const [payer, stays, rejoins] = h.people;
    const { order, payment } = await checkout(gateway, d, payer, h.id);
    expect((await rejoins.account.client.rpc("leave_household", { p_actor: rejoins.member })).error).toBeNull();
    await join(h.id, payer, rejoins.account);
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    const o = (await status(payer, h.id)).order!;
    expect(o).toMatchObject({ status: "review_required", review_reason: "member_left", review_resolvable: true, review_keepable: false });
    expect(o.review_participants).toEqual([payer.member, stays.member]);
    const done = await payer.account.client.rpc("resolve_pro_review", {
      p_actor: payer.member, p_order: order.id, p_split: "exact", p_participants: o.review_participants, p_amounts: [15000, 15000],
    });
    expect(done.error).toBeNull();
  });

  it("a stale split can be replaced by any Member", async () => {
    const h = await household("Replace flat", ["Asha", "Bo"]);
    const order = await confirmEqual(h.people[0], h.id);
    expect((await status(h.people[1], h.id)).order).toMatchObject({ id: order.id, replaceable: false });
    // Someone joins: the purchaser's split is stale, and anyone may confirm a fresh one.
    await join(h.id, h.people[0], await person("Cy"));
    expect((await status(h.people[1], h.id)).order).toMatchObject({ id: order.id, replaceable: true });
    const fresh = await confirmEqual(h.people[1], h.id);
    expect(fresh.id).not.toBe(order.id);
    expect(fresh.purchaser_id).toBe(h.people[1].member);
  });

  it("refuses multi-dimensional Share arrays", async () => {
    const h = await household("Matrix flat", ["Asha", "Bo"]);
    const s = await status(h.people[0], h.id);
    const ids = s.preview!.shares.map((x) => x.member_id);
    const { error } = await h.people[0].account.client.rpc("confirm_pro_purchase", {
      p_actor: h.people[0].member,
      p_roster_version: s.preview!.roster_version,
      p_split: "exact",
      p_participants: ids,
      p_amounts: [[15000], [15000]],
      p_household_agreed: true,
    });
    expect(error?.message).toBe("invalid_share");
    const nested = await h.people[0].account.client.rpc("confirm_pro_purchase", {
      p_actor: h.people[0].member,
      p_roster_version: s.preview!.roster_version,
      p_split: "equal",
      p_participants: [ids],
      p_amounts: null,
      p_household_agreed: true,
    });
    expect(nested.error?.message).toBe("invalid_participant");
  });

  it("counts offer views and reports adoption in aggregate only", async () => {
    const db = adminClient();
    expect((await db.rpc("record_pro_event", { p_event: "offer_view" })).error).toBeNull();
    expect((await db.rpc("record_pro_event", { p_event: "bogus" })).error?.message).toBe("invalid_event");
    const h = await household("Metrics flat", ["Asha"]);
    expect((await h.people[0].account.client.rpc("record_pro_event", { p_event: "offer_view" })).error).not.toBeNull();
    const { data } = await db.rpc("pro_purchase_metrics");
    const m = data as { last_30_days: Record<string, number>; adoption: Record<string, number> };
    expect(m.last_30_days.offer_views).toBeGreaterThanOrEqual(1);
    expect(m.adoption).toHaveProperty("custom_schedules");
    expect(m.adoption).toHaveProperty("pro_households");
  });
});

describe("Spec 5 review fixes, round 2", () => {
  it("a payment whose mismatch was dismissed never grants Pro when it completes at the wrong amount", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Dismissed rupee flat", ["Asha", "Bo"]);
    const { order, payment } = await checkout(gateway, d, h.people[0], h.id);
    gateway.set(payment.id, { status: "pending", amount: 100 });
    await refresh(d, h.id);
    const db = adminClient();
    const { data: issue } = await db.from("pro_payment_issues").select("id").eq("order_id", order.id).is("resolved_at", null).single();
    await db.rpc("resolve_pro_issue", { p_issue: issue!.id, p_operator: "ops", p_resolution: "dismissed", p_note: "looked like a glitch" });

    gateway.set(payment.id, { status: "captured", amount: 100 });
    await refresh(d, h.id);
    expect((await status(h.people[0], h.id)).pro).toBe(false);
    expect((await status(h.people[0], h.id)).order).toMatchObject({ id: order.id, status: "pending" });
    expect((await linkedRecords(h.id)).expenses).toHaveLength(0);
  });

  it("a revised split can't charge someone outside the confirmed snapshot, whatever their joining date", async () => {
    const gateway = new FakeGateway();
    const d = deps(gateway);
    const h = await household("Snapshot flat", ["Asha", "Bo", "Cy"]);
    const [payer, stays, leaves] = h.people;
    const { order, payment } = await checkout(gateway, d, payer, h.id);
    expect((await leaves.account.client.rpc("leave_household", { p_actor: leaves.member })).error).toBeNull();
    const late = await join(h.id, payer, await person("Dee"));
    // As if their invite had been accepted in a transaction that began before the split was agreed.
    await adminClient().from("members").update({ created_at: new Date(Date.now() - 3600_000).toISOString() }).eq("id", late.member);
    gateway.set(payment.id, { status: "captured" });
    await refresh(d, h.id);
    const o = (await status(payer, h.id)).order!;
    expect(o).toMatchObject({ status: "review_required", review_reason: "member_left" });
    expect(o.review_participants).toEqual([payer.member, stays.member]);
    const refused = await payer.account.client.rpc("resolve_pro_review", {
      p_actor: payer.member, p_order: order.id, p_split: "exact",
      p_participants: [payer.member, stays.member, late.member], p_amounts: [10000, 10000, 10000],
    });
    expect(refused.error?.message).toBe("invalid_participant");
  });

  it("a claimed webhook event isn't claimed again by an overlapping reconcile", async () => {
    const db = adminClient();
    const inserted = await db
      .from("pro_webhook_events")
      .insert({ dedupe_key: `event:${randomUUID()}`, payment_id_hint: randomUUID(), received_at: new Date(Date.now() - 3600_000).toISOString() })
      .select("id")
      .single();
    expect(inserted.error).toBeNull();
    const ids = async () => ((await db.rpc("claim_pro_webhook_events", { p_limit: 100 })).data as { id: string }[]).map((e) => e.id);
    expect(await ids()).toContain(inserted.data!.id);
    expect(await ids()).not.toContain(inserted.data!.id);
    const row = await db.from("pro_webhook_events").select("process_attempts").eq("id", inserted.data!.id).single();
    expect(row.data!.process_attempts).toBe(1);
    await db.from("pro_webhook_events").delete().eq("id", inserted.data!.id);
  });

  it("says the checkout failed when the Household stopped being eligible just before the gateway call", async () => {
    const gateway = new FakeGateway();
    const db = adminClient();
    const h = await household("Archived mid-way flat", ["Asha", "Bo"]);
    const archiveFirst = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "rpc") return Reflect.get(target, prop, receiver);
        return async (fn: string, args: Record<string, unknown>) => {
          if (fn === "claim_pro_init") await db.from("households").update({ archived_at: new Date().toISOString() }).eq("id", h.id);
          return target.rpc(fn, args);
        };
      },
    });
    const d = deps(gateway, undefined, { db: archiveFirst });
    const order = await confirmEqual(h.people[0], h.id);
    expect(await begin(d, h.people[0], order.id)).toEqual({ kind: "failed" });
    expect(gateway.initCalls).toBe(0);
    await db.from("households").update({ archived_at: null }).eq("id", h.id);
    expect((await status(h.people[0], h.id)).history.find((o) => o.id === order.id)).toMatchObject({
      status: "failed",
      failure_reason: "checkout_not_sent",
    });
  });

  it("counts every 30-day figure over the same 30 days", async () => {
    const db = adminClient();
    const day = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
    const views = async () => ((await db.rpc("pro_purchase_metrics")).data as { last_30_days: { offer_views: number } }).last_30_days.offer_views;
    const before = await views();
    expect((await db.from("pro_event_counts").insert({ day, event: "offer_view", count: 1_000_000 })).error).toBeNull();
    try {
      expect((await views()) - before).toBeLessThan(1_000_000);
    } finally {
      await db.from("pro_event_counts").delete().eq("day", day).eq("event", "offer_view");
    }
  });
});
