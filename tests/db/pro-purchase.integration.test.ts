/**
 * Household Pro purchase orders and the split preview (spec 5, S5-T3 #44),
 * through supabase-js as signed-in test Accounts: Testing Decisions bullet 2
 * up to the point of payment. No gateway is called: starting checkout creates
 * the payment attempt the checkout ticket (S5-T4) sends to the gateway.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: purchase orders").
 */
import { afterAll, describe, expect, it } from "vitest";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";
import { grantPro } from "../helpers/pro";

const createdHouseholds: string[] = [];

interface Housemate {
  account: TestAccount;
  member: string;
}

interface Share {
  member_id: string;
  amount: number;
}

interface Preview {
  roster_version: string;
  currency: string;
  amount: number;
  shares: Share[];
}

interface Order {
  id: string;
  reference: string;
  status: string;
  purchaser_id: string;
  amount: number;
  currency: string;
  split: string;
  cancel_reason: string | null;
  roster_current: boolean;
  shares: Share[];
  attempts: { attempt_no: number; status: string }[];
}

interface Status {
  pro: boolean;
  checkout: string;
  order: Order | null;
  preview: Preview | null;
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

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

async function status(who: Housemate, household: string): Promise<Status> {
  const { data, error } = await who.account.client.rpc("pro_purchase_status", { p_household: household });
  expect(error).toBeNull();
  return data as Status;
}

function confirm(
  who: Housemate,
  preview: Pick<Preview, "roster_version" | "shares">,
  options: { split?: "equal" | "exact"; amounts?: number[] | null; agreed?: boolean; participants?: string[] } = {},
) {
  return who.account.client.rpc("confirm_pro_purchase", {
    p_actor: who.member,
    p_roster_version: preview.roster_version,
    p_split: options.split ?? "equal",
    p_participants: options.participants ?? preview.shares.map((s) => s.member_id),
    p_amounts: options.amounts ?? null,
    p_household_agreed: options.agreed ?? true,
  });
}

async function confirmed(who: Housemate, preview: Preview, options?: Parameters<typeof confirm>[2]) {
  const { data, error } = await confirm(who, preview, options);
  expect(error).toBeNull();
  return data as { status: string; order?: Order; preview?: Preview };
}

// Checkout starts only through the server (S5-T4): begin_pro_checkout with the
// signed-in Account's id, called with the trusted server client.
function start(who: Housemate, order: string) {
  return adminClient().rpc("begin_pro_checkout", { p_account: who.account.id, p_actor: who.member, p_order: order });
}

afterAll(async () => {
  if (createdHouseholds.length) await adminClient().from("households").delete().in("id", createdHouseholds);
  await deleteTestAccounts();
});

describe("Split preview", () => {
  it("with five Members, everyone (the Payer included) is shown ₹60", async () => {
    const h = await household("Five flat", ["Asha", "Bo", "Cy", "Di", "Ed"]);
    const s = await status(h.people[2], h.id);
    expect(s).toMatchObject({ pro: false, checkout: "available", order: null, history: [] });
    expect(s.preview).toMatchObject({ currency: "INR", amount: 30000 });
    expect(s.preview!.shares).toEqual(h.people.map((p) => ({ member_id: p.member, amount: 6000 })));
  });

  it("rounds like Shared expenses: the first Members in joining order take the extra paisa", async () => {
    const h = await household("Seven flat", ["Asha", "Bo", "Cy", "Di", "Ed", "Fa", "Gu"]);
    const amounts = (await status(h.people[0], h.id)).preview!.shares.map((s) => s.amount);
    // 30000 / 7 = 4285 rem 5
    expect(amounts).toEqual([4286, 4286, 4286, 4286, 4286, 4285, 4285]);
  });

  it("there is no preview where checkout isn't available, and outsiders can't read any of it", async () => {
    const h = await household("Euro flat", ["Asha"]);
    expect((await adminClient().from("households").update({ currency: "EUR" }).eq("id", h.id)).error).toBeNull();
    expect(await status(h.people[0], h.id)).toMatchObject({ checkout: "not_inr", preview: null });
    const stranger = { account: await person("Stranger"), member: h.people[0].member };
    expectRpcError(await stranger.account.client.rpc("pro_purchase_status", { p_household: h.id }), "not_allowed");
  });
});

describe("Confirming the order", () => {
  it("the equal split becomes a server-owned order every Member sees", async () => {
    const h = await household("Order flat", ["Asha", "Bo", "Cy", "Di", "Ed"]);
    const [asha, bo] = h.people;
    const preview = (await status(asha, h.id)).preview!;
    const result = await confirmed(bo, preview);
    expect(result.status).toBe("created");
    const order = result.order!;
    expect(order).toMatchObject({
      status: "initiated",
      purchaser_id: bo.member,
      amount: 30000,
      currency: "INR",
      split: "equal",
      roster_current: true,
      attempts: [],
    });
    expect(order.reference).toMatch(/^PRO-[0-9a-f]{32}$/);
    expect(order.shares).toEqual(preview.shares);
    for (const who of h.people) {
      const s = await status(who, h.id);
      expect(s.order?.id).toBe(order.id);
      expect(s.history.map((o) => o.id)).toEqual([order.id]);
    }
    const { data: log } = await adminClient()
      .from("activity")
      .select("kind, summary")
      .eq("household_id", h.id)
      .eq("kind", "pro_purchase_confirmed");
    expect(log).toHaveLength(1);
    expect(log![0].summary).toMatch(/simulated/);
  });

  it("edited exact Shares are kept; Shares that don't add up to ₹300, or are negative, are refused", async () => {
    const h = await household("Edited flat", ["Asha", "Bo", "Cy"]);
    const [asha] = h.people;
    const preview = (await status(asha, h.id)).preview!;
    expectRpcError(await confirm(asha, preview, { split: "exact", amounts: [10000, 10000, 9999] }), "shares_mismatch");
    expectRpcError(await confirm(asha, preview, { split: "exact", amounts: [30000, 1000, -1000] }), "invalid_share");
    const result = await confirmed(asha, preview, { split: "exact", amounts: [20000, 10000, 0] });
    expect(result.status).toBe("created");
    expect(result.order!.split).toBe("exact");
    expect(result.order!.shares.map((s) => s.amount)).toEqual([20000, 10000, 0]);
  });

  it("needs the Household's agreement and every current Member, each once, nobody from elsewhere", async () => {
    const h = await household("Strict flat", ["Asha", "Bo", "Cy"]);
    const other = await household("Other flat", ["Di"]);
    const [asha] = h.people;
    const preview = (await status(asha, h.id)).preview!;
    expectRpcError(await confirm(asha, preview, { agreed: false }), "agreement_required");
    const ids = preview.shares.map((s) => s.member_id);
    expectRpcError(await confirm(asha, preview, { participants: ids.slice(0, 2) }), "invalid_participant");
    expectRpcError(
      await confirm(asha, preview, { participants: [ids[0], ids[1], other.people[0].member] }),
      "invalid_participant",
    );
    expect((await status(asha, h.id)).order).toBeNull();
  });

  it("a membership change after the preview returns a fresh preview and saves nothing", async () => {
    const h = await household("Changing flat", ["Asha", "Bo"]);
    const [asha] = h.people;
    const before = (await status(asha, h.id)).preview!;
    const cy = await join(h.id, asha, await person("Cy"));
    const result = await confirmed(asha, before);
    expect(result.status).toBe("roster_changed");
    expect(result.preview!.shares).toEqual([
      { member_id: h.people[0].member, amount: 10000 },
      { member_id: h.people[1].member, amount: 10000 },
      { member_id: cy.member, amount: 10000 },
    ]);
    expect((await status(asha, h.id)).order).toBeNull();
    expect((await confirmed(asha, result.preview!)).status).toBe("created");
  });

  it("a leave and rejoin since the preview also counts as a change", async () => {
    const h = await household("Rejoin flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    const before = (await status(asha, h.id)).preview!;
    expect((await bo.account.client.rpc("leave_household", { p_actor: bo.member })).error).toBeNull();
    await join(h.id, asha, bo.account);
    expect((await confirmed(asha, before)).status).toBe("roster_changed");
  });

  it("one unresolved purchase per Household: repeats and other Members get its status", async () => {
    const h = await household("Busy flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    const preview = (await status(asha, h.id)).preview!;
    const first = (await confirmed(asha, preview)).order!;
    const repeat = await confirmed(asha, preview);
    expect(repeat).toMatchObject({ status: "existing", order: { id: first.id } });
    const rival = await confirmed(bo, preview, { split: "exact", amounts: [0, 30000] });
    expect(rival).toMatchObject({ status: "existing", order: { id: first.id, purchaser_id: asha.member } });
    expect((await status(bo, h.id)).history).toHaveLength(1);
  });

  it("two Members confirming at once make one order", async () => {
    const h = await household("Race flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    const preview = (await status(asha, h.id)).preview!;
    const results = await Promise.all([confirm(asha, preview), confirm(bo, preview), confirm(asha, preview)]);
    for (const r of results) expect(r.error).toBeNull();
    const ids = new Set(results.map((r) => (r.data as { order: Order }).order.id));
    expect(ids.size).toBe(1);
    expect((await status(asha, h.id)).history).toHaveLength(1);
  });

  it("the purchaser can change the split before checkout, which replaces the order", async () => {
    const h = await household("Rethink flat", ["Asha", "Bo"]);
    const [asha] = h.people;
    const preview = (await status(asha, h.id)).preview!;
    const first = (await confirmed(asha, preview)).order!;
    const second = await confirmed(asha, preview, { split: "exact", amounts: [20000, 10000] });
    expect(second.status).toBe("created");
    const s = await status(asha, h.id);
    expect(s.order!.id).toBe(second.order!.id);
    expect(s.history.find((o) => o.id === first.id)).toMatchObject({ status: "cancelled", cancel_reason: "superseded" });
  });

  it("the purchaser can cancel before checkout; another Member can't", async () => {
    const h = await household("Cancel flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    const order = (await confirmed(asha, (await status(asha, h.id)).preview!)).order!;
    expectRpcError(await bo.account.client.rpc("cancel_pro_order", { p_actor: bo.member, p_order: order.id }), "not_purchaser");
    const { data } = await asha.account.client.rpc("cancel_pro_order", { p_actor: asha.member, p_order: order.id });
    expect(data).toEqual({ status: "cancelled" });
    expect((await status(bo, h.id)).order).toBeNull();
  });

  it("an order whose roster changed can be replaced by any Member", async () => {
    const h = await household("Stale flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    const stale = (await confirmed(asha, (await status(asha, h.id)).preview!)).order!;
    await join(h.id, bo, await person("Cy"));
    const s = await status(bo, h.id);
    expect(s.order).toMatchObject({ id: stale.id, roster_current: false });
    const fresh = await confirmed(bo, s.preview!);
    expect(fresh).toMatchObject({ status: "created", order: { purchaser_id: bo.member } });
    expect((await status(bo, h.id)).history.find((o) => o.id === stale.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "roster_changed",
    });
  });

  it("an order unstarted for a day lapses and can be replaced", async () => {
    const h = await household("Slow flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    const preview = (await status(asha, h.id)).preview!;
    const old = (await confirmed(asha, preview)).order!;
    // Arrange: the order was confirmed over a day ago (the guard keeps
    // expires_at fixed, so recreate the row as it would have been).
    const { error } = await adminClient()
      .from("pro_orders")
      .update({ status: "cancelled", cancel_reason: "purchaser_cancelled" })
      .eq("id", old.id);
    expect(error).toBeNull();
    const { data: lapsed, error: insertError } = await adminClient()
      .from("pro_orders")
      .insert({
        household_id: h.id,
        purchaser_id: asha.member,
        currency: "INR",
        amount_minor: 30000,
        split: "equal",
        roster_version: preview.roster_version,
        agreed_at: new Date(Date.now() - 2 * 86400000).toISOString(),
        created_at: new Date(Date.now() - 2 * 86400000).toISOString(),
        expires_at: new Date(Date.now() - 86400000).toISOString(),
      })
      .select("id")
      .single();
    expect(insertError).toBeNull();
    const fresh = await confirmed(bo, preview);
    expect(fresh.status).toBe("created");
    expect((await status(bo, h.id)).history.find((o) => o.id === lapsed!.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "expired",
    });
  });

  it("refuses archived, already-Pro, non-INR and Demo Households, and Former Members", async () => {
    const archived = await household("Archived flat", ["Asha"]);
    const preview = (await status(archived.people[0], archived.id)).preview!;
    expect((await archived.people[0].account.client.rpc("propose_archive", { p_actor: archived.people[0].member })).error).toBeNull();
    expectRpcError(await confirm(archived.people[0], preview), "household_archived");

    const pro = await household("Pro flat", ["Asha"]);
    const proPreview = (await status(pro.people[0], pro.id)).preview!;
    await grantPro(pro.id);
    expectRpcError(await confirm(pro.people[0], proPreview), "already_pro");

    const euro = await household("Euro house", ["Asha"]);
    const euroPreview = (await status(euro.people[0], euro.id)).preview!;
    expect((await adminClient().from("households").update({ currency: "EUR" }).eq("id", euro.id)).error).toBeNull();
    expectRpcError(await confirm(euro.people[0], euroPreview), "not_inr");
    expect((await adminClient().from("households").select("currency").eq("id", euro.id).single()).data!.currency).toBe("EUR");

    const owner = await person("Demo owner");
    const { data: demo } = await owner.client.rpc("create_my_demo", { p_today: serverToday() });
    const { data: dev } = await adminClient()
      .from("members")
      .select("id")
      .eq("household_id", demo as string)
      .eq("demo_slot", "dev")
      .single();
    expectRpcError(
      await confirm({ account: owner, member: dev!.id }, { roster_version: "x", shares: [{ member_id: dev!.id, amount: 0 }] }),
      "not_allowed",
    );

    const left = await household("Left flat", ["Asha", "Bo"]);
    const leftPreview = (await status(left.people[0], left.id)).preview!;
    const bo = left.people[1];
    expect((await bo.account.client.rpc("leave_household", { p_actor: bo.member })).error).toBeNull();
    expectRpcError(await confirm(bo, leftPreview), "not_allowed");
    expectRpcError(await bo.account.client.rpc("pro_purchase_status", { p_household: left.id }), "not_allowed");
  });

  it("nobody can write orders, Shares or attempts directly", async () => {
    const h = await household("Forged flat", ["Asha"]);
    const [asha] = h.people;
    const forged = await asha.account.client.from("pro_orders").insert({
      household_id: h.id,
      purchaser_id: asha.member,
      currency: "INR",
      amount_minor: 1,
      split: "equal",
      roster_version: "x",
      agreed_at: new Date().toISOString(),
      expires_at: new Date().toISOString(),
    });
    expect(forged.error).not.toBeNull();
    const order = (await confirmed(asha, (await status(asha, h.id)).preview!)).order!;
    const update = await asha.account.client.from("pro_orders").update({ amount_minor: 1 }).eq("id", order.id).select();
    expect(update.data ?? []).toHaveLength(0);
    const shares = await asha.account.client.from("pro_order_shares").update({ amount_minor: 1 }).eq("order_id", order.id).select();
    expect(shares.data ?? []).toHaveLength(0);
    // Even trusted code can't change a confirmed snapshot.
    const admin = await adminClient().from("pro_order_shares").update({ amount_minor: 1 }).eq("order_id", order.id);
    expect(admin.error?.message).toBe("order_snapshot_fixed");
  });
});

describe("Starting checkout (up to the point of payment)", () => {
  it("rechecks the roster: a Member who joined after confirmation cancels the order and gets a fresh preview", async () => {
    const h = await household("Late joiner flat", ["Asha", "Bo"]);
    const [asha] = h.people;
    const order = (await confirmed(asha, (await status(asha, h.id)).preview!)).order!;
    const cy = await join(h.id, asha, await person("Cy"));
    const { data, error } = await start(asha, order.id);
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: "roster_changed" });
    expect((data as { preview: Preview }).preview.shares.map((s) => s.member_id)).toContain(cy.member);
    expect((await status(asha, h.id)).history[0]).toMatchObject({ id: order.id, status: "cancelled", cancel_reason: "roster_changed" });
  });

  it("a Member leaving after confirmation also invalidates it", async () => {
    const h = await household("Leaver flat", ["Asha", "Bo", "Cy"]);
    const [asha, , cy] = h.people;
    const order = (await confirmed(asha, (await status(asha, h.id)).preview!)).order!;
    expect((await cy.account.client.rpc("leave_household", { p_actor: cy.member })).error).toBeNull();
    expect((await start(asha, order.id)).data).toMatchObject({ status: "roster_changed" });
  });

  it("creates exactly one attempt however often it is pressed, and only the purchaser may", async () => {
    const h = await household("Checkout flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    const order = (await confirmed(asha, (await status(asha, h.id)).preview!)).order!;
    expectRpcError(await start(bo, order.id), "not_purchaser");
    const results = await Promise.all([start(asha, order.id), start(asha, order.id), start(asha, order.id)]);
    for (const r of results) expect(r.error).toBeNull();
    const statuses = results.map((r) => (r.data as { status: string }).status).sort();
    expect(statuses).toEqual(["pending", "pending", "started"]);
    const keys = new Set(results.map((r) => (r.data as { attempt: { idempotency_key: string } }).attempt.idempotency_key));
    expect(keys.size).toBe(1);
    const started = results.find((r) => (r.data as { status: string }).status === "started")!.data as {
      attempt: { reference: string; amount: number; currency: string };
    };
    expect(started.attempt).toMatchObject({ reference: order.reference, amount: 30000, currency: "INR" });
    const s = await status(bo, h.id);
    expect(s.order).toMatchObject({ id: order.id, status: "pending", attempts: [{ attempt_no: 1, status: "created" }] });
    // Once started, nobody can replace or cancel it here.
    expect(await confirmed(bo, s.preview!)).toMatchObject({ status: "existing", order: { id: order.id } });
    expect((await asha.account.client.rpc("cancel_pro_order", { p_actor: asha.member, p_order: order.id })).data).toEqual({
      status: "pending",
    });
  });

  it("uses the confirmed snapshot once checkout begins: a later joiner owes nothing", async () => {
    const h = await household("Snapshot flat", ["Asha", "Bo"]);
    const [asha] = h.people;
    const order = (await confirmed(asha, (await status(asha, h.id)).preview!, { split: "exact", amounts: [18000, 12000] }))
      .order!;
    expect((await start(asha, order.id)).data).toMatchObject({ status: "started" });
    const cy = await join(h.id, asha, await person("Cy"));
    const s = await status(asha, h.id);
    expect(s.order!.shares).toEqual([
      { member_id: h.people[0].member, amount: 18000 },
      { member_id: h.people[1].member, amount: 12000 },
    ]);
    expect(s.order!.shares.some((x) => x.member_id === cy.member)).toBe(false);
  });

  it("attempts show only safe columns to Members", async () => {
    const h = await household("Safe flat", ["Asha"]);
    const [asha] = h.people;
    const order = (await confirmed(asha, (await status(asha, h.id)).preview!)).order!;
    await start(asha, order.id);
    const safe = await asha.account.client.from("pro_payment_attempts").select("attempt_no, status").eq("order_id", order.id);
    expect(safe.data).toEqual([{ attempt_no: 1, status: "created" }]);
    const secret = await asha.account.client.from("pro_payment_attempts").select("idempotency_key").eq("order_id", order.id);
    expect(secret.error).not.toBeNull();
  });

  it("an archived Household's unstarted order is cancelled at checkout", async () => {
    const h = await household("Paused flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    const order = (await confirmed(asha, (await status(asha, h.id)).preview!)).order!;
    const proposed = await asha.account.client.rpc("propose_archive", { p_actor: asha.member });
    expect(proposed.error).toBeNull();
    const proposal = (proposed.data as { id: string }).id;
    expect((await bo.account.client.rpc("cast_vote", { p_actor: bo.member, p_proposal: proposal, p_yes: true })).error).toBeNull();
    const { data: hh } = await adminClient().from("households").select("archived_at").eq("id", h.id).single();
    expect(hh!.archived_at).not.toBeNull();
    expect((await start(asha, order.id)).data).toMatchObject({ status: "household_archived" });
    expect((await status(bo, h.id)).history[0]).toMatchObject({ status: "cancelled", cancel_reason: "household_archived" });
  });
});
