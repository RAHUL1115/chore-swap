/**
 * Seam: simplified repayment suggestions (spec 5, S5-T8, story 19), through
 * supabase-js as signed-in test Accounts. The Pro-only read of what can be
 * netted (disputed, pending and Former Member obligations left out), then
 * recording a simplified repayment whose legs are the original debts: nothing
 * counts until its recipient confirms, which clears every leg exactly once and
 * blocks a second repayment against the same amounts.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: simplified repayments").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberNets, pairBalances, simplifyDebts, type LedgerEntry } from "@/lib/rules";
import { grantPro } from "../helpers/pro";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

const createdHouseholds: string[] = [];
const today = serverToday();

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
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

async function ledger(client: SupabaseClient, household: string): Promise<LedgerEntry[]> {
  const { data, error } = await client
    .from("ledger_entries")
    .select("source, source_id, debtor_id, creditor_id, amount_minor, occurred_on, disputed")
    .eq("household_id", household);
  expect(error).toBeNull();
  return data!.map((e) => ({
    source: e.source ?? "expense",
    sourceId: e.source_id,
    debtorId: e.debtor_id,
    creditorId: e.creditor_id,
    amount: e.amount_minor,
    occurredOn: e.occurred_on,
    disputed: e.disputed ?? false,
  }));
}

interface Simplification {
  debts: { debtor_id: string; creditor_id: string; amount: number }[];
  left_out: { debtor_id: string; creditor_id: string; amount: number; disputed: number; reason: string }[];
}

describe("simplified repayments", () => {
  let asha: TestAccount;
  let bo: TestAccount;
  let chen: TestAccount;
  let dev: TestAccount;

  /** A fresh Household of Asha, Bo, Chen and Dev (ids a, b, c, d), with Pro unless `free`. */
  async function flat(name: string, { free = false } = {}) {
    const { data: household, error } = await asha.client.rpc("create_household", { p_name: name });
    expect(error).toBeNull();
    const h = household as string;
    createdHouseholds.push(h);
    const ids = { h, a: await memberId(asha, h), b: "", c: "", d: "" };
    for (const [joiner, key] of [[bo, "b"], [chen, "c"], [dev, "d"]] as const) {
      const invite = await asha.client.rpc("create_invite", { p_actor: ids.a, p_email: joiner.email });
      expect(invite.error).toBeNull();
      const joined = await joiner.client.rpc("accept_invite", { p_token: (invite.data as { token: string }).token });
      expect(joined.error).toBeNull();
      ids[key] = await memberId(joiner, h);
    }
    if (!free) await grantPro(h);
    return ids;
  }

  /** `payer` pays `total` split equally between themselves and `other`: other owes payer half. */
  async function owe(client: SupabaseClient, payer: string, other: string, total: number, description = "Groceries") {
    const { data, error } = await client.rpc("record_expense", {
      p_actor: payer,
      p_total: total,
      p_category: "groceries",
      p_description: description,
      p_spent_on: today,
      p_today: today,
      p_split: "equal",
      p_participants: [payer, other],
      p_amounts: null,
      p_currency: "INR",
    });
    expect(error).toBeNull();
    return (data as { expense_id: string }).expense_id;
  }

  async function simplification(client: SupabaseClient, h: string) {
    const result = await client.rpc("repayment_simplification", { p_household: h });
    expect(result.error).toBeNull();
    return result.data as unknown as Simplification;
  }

  function plan(s: Simplification) {
    return simplifyDebts(s.debts.map((d) => ({ debtorId: d.debtor_id, creditorId: d.creditor_id, amount: d.amount })));
  }

  const legsJson = (legs: { debtorId: string; creditorId: string; amount: number }[]) =>
    legs.map((l) => ({ debtor_id: l.debtorId, creditor_id: l.creditorId, amount: l.amount }));

  function record(client: SupabaseClient, actor: string, recipient: string, amount: number, legs: { debtorId: string; creditorId: string; amount: number }[]) {
    return client.rpc("record_simplified_repayment", {
      p_actor: actor,
      p_recipient: recipient,
      p_amount: amount,
      p_legs: legsJson(legs),
    });
  }

  async function owes(client: SupabaseClient, h: string, debtor: string, creditor: string) {
    return pairBalances(await ledger(client, h)).find((b) => b.debtorId === debtor && b.creditorId === creditor)?.amount ?? 0;
  }

  beforeAll(async () => {
    [asha, bo, chen, dev] = await Promise.all(["Asha", "Bo", "Chen", "Dev"].map((n) => createTestAccount(n)));
  });

  afterAll(async () => {
    if (createdHouseholds.length) {
      const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
      expect(error).toBeNull();
    }
    await deleteTestAccounts();
  });

  it("A owes B ₹500 and B owes C ₹500: previews A paying C ₹500, and confirmation clears both exactly once", async () => {
    const { h, a, b, c } = await flat("Netting flat");
    await owe(bo.client, b, a, 100000); // Asha owes Bo ₹500
    await owe(chen.client, c, b, 100000); // Bo owes Chen ₹500
    expect(memberNets(pairBalances(await ledger(asha.client, h)))).toEqual({ [a]: -50000, [b]: 0, [c]: 50000 });

    const suggestion = plan(await simplification(asha.client, h));
    expect(suggestion).toEqual([
      {
        payerId: a,
        recipientId: c,
        amount: 50000,
        legs: [
          { debtorId: a, creditorId: b, amount: 50000 },
          { debtorId: b, creditorId: c, amount: 50000 },
        ],
      },
    ]);

    // A suggestion alone changes nothing; recording one is pending until Chen confirms.
    expect(await owes(asha.client, h, a, b)).toBe(50000);
    const recorded = await record(asha.client, a, c, 50000, suggestion[0].legs);
    expect(recorded.error).toBeNull();
    const id = recorded.data as string;
    expect(await owes(asha.client, h, a, b)).toBe(50000);
    expect(await owes(asha.client, h, b, c)).toBe(50000);

    // While it's pending, nobody can repay against the same amounts, nor simplify them again.
    expect((await asha.client.rpc("record_repayment", { p_actor: a, p_recipient: b, p_amount: 50000 })).error).not.toBeNull();
    expect((await bo.client.rpc("record_repayment", { p_actor: b, p_recipient: c, p_amount: 20000 })).error?.message).toBe(
      "exceeds_balance",
    );
    expectRpcError(await record(asha.client, a, c, 50000, suggestion[0].legs), "suggestion_changed");
    expect((await simplification(asha.client, h)).debts).toEqual([]);

    // A leg is not a repayment of its own: Bo can't confirm Asha's part alone.
    const { data: legs } = await adminClient().from("settlements").select("id, payer_id, recipient_id").eq("simplified_id", id);
    expect(legs).toHaveLength(2);
    const legToBo = legs!.find((l) => l.recipient_id === b)!;
    expectRpcError(await bo.client.rpc("confirm_repayment", { p_actor: b, p_repayment: legToBo.id }), "part_of_simplified_repayment");
    // Only the recipient confirms.
    expectRpcError(await bo.client.rpc("confirm_simplified_repayment", { p_actor: b, p_repayment: id }), "not_recipient");

    const confirmed = await chen.client.rpc("confirm_simplified_repayment", { p_actor: c, p_repayment: id });
    expect(confirmed.error).toBeNull();
    expect(confirmed.data).toEqual({ status: "confirmed" });
    expect(await owes(asha.client, h, a, b)).toBe(0);
    expect(await owes(asha.client, h, b, c)).toBe(0);
    // Everyone is square: Bo's net never moved, Asha's and Chen's are settled.
    expect(pairBalances(await ledger(asha.client, h))).toEqual([]);

    // Exactly once: confirming again changes nothing.
    const again = await chen.client.rpc("confirm_simplified_repayment", { p_actor: c, p_repayment: id });
    expect(again.data).toEqual({ status: "confirmed" });
    const settlementRows = (await ledger(asha.client, h)).filter((l) => l.source === "settlement");
    expect(settlementRows).toHaveLength(2);
    // Original records stay as they were.
    const { data: expenses } = await asha.client.from("expenses").select("total_minor, reversed_at").eq("household_id", h);
    expect(expenses).toEqual([
      { total_minor: 100000, reversed_at: null },
      { total_minor: 100000, reversed_at: null },
    ]);
    const { data: activity } = await adminClient().from("activity").select("kind").eq("household_id", h);
    expect(activity!.map((x) => x.kind)).toEqual(
      expect.arrayContaining(["simplified_repayment_recorded", "simplified_repayment_confirmed"]),
    );
  });

  it("a recipient who leaves while it's pending still sees who paid them", async () => {
    const { h, a, b, c } = await flat("Named flat");
    await owe(bo.client, b, a, 100000);
    await owe(chen.client, c, b, 100000);
    const [suggestion] = plan(await simplification(asha.client, h));
    expect((await record(asha.client, a, c, 50000, suggestion.legs)).error).toBeNull();
    expect((await chen.client.rpc("leave_household", { p_actor: c })).error).toBeNull();
    const { data, error } = await chen.client.rpc("former_household", { p_household: h });
    expect(error).toBeNull();
    const names = (data as { names: { id: string; display_name: string }[] }).names;
    expect(names.map((n) => n.id).sort()).toEqual([a, c].sort());
    expect(names.find((n) => n.id === a)?.display_name).toBe("Asha");
  });

  it("leaves out disputed amounts, pairs with a pending repayment and Former Members", async () => {
    const { h, a, b, c, d } = await flat("Left out flat");
    await owe(bo.client, b, a, 100000); // Asha owes Bo ₹500
    await owe(chen.client, c, b, 100000); // Bo owes Chen ₹500
    const disputed = await owe(chen.client, c, b, 20000, "Taxi"); // Bo owes Chen ₹100 more, disputed
    expect((await bo.client.rpc("open_dispute", { p_actor: b, p_expense: disputed, p_reason: "Not my taxi" })).error).toBeNull();
    await owe(dev.client, d, c, 40000); // Chen owes Dev ₹200, with a pending repayment
    expect((await chen.client.rpc("record_repayment", { p_actor: c, p_recipient: d, p_amount: 5000 })).error).toBeNull();

    const s = await simplification(bo.client, h);
    expect(s.debts).toEqual(
      expect.arrayContaining([
        { debtor_id: a, creditor_id: b, amount: 50000 },
        { debtor_id: b, creditor_id: c, amount: 50000 },
      ]),
    );
    expect(s.debts).toHaveLength(2);
    expect(s.left_out).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ debtor_id: b, creditor_id: c, disputed: 10000, reason: "disputed" }),
        expect.objectContaining({ debtor_id: c, creditor_id: d, amount: 20000, reason: "pending" }),
      ]),
    );

    // Dev leaves: Chen–Dev is a Former Member's obligation.
    expect((await chen.client.rpc("cancel_repayment", { p_actor: c, p_repayment: (await adminClient().from("settlements").select("id").eq("household_id", h).single()).data!.id })).error).toBeNull();
    expect((await dev.client.rpc("leave_household", { p_actor: d })).error).toBeNull();
    const after = await simplification(bo.client, h);
    expect(after.debts).toHaveLength(2);
    expect(after.left_out).toEqual(
      expect.arrayContaining([expect.objectContaining({ debtor_id: c, creditor_id: d, amount: 20000, reason: "former_member" })]),
    );
    // A forged request to pay a Former Member through a left-out pair is refused.
    expectRpcError(
      await record(bo.client, b, d, 20000, [
        { debtorId: b, creditorId: c, amount: 20000 },
        { debtorId: c, creditorId: d, amount: 20000 },
      ]),
      "invalid_recipient",
    );
  });

  it("refuses legs that don't add up to the payment or claim more than is owed", async () => {
    const { h, a, b, c } = await flat("Checked flat");
    await owe(bo.client, b, a, 100000);
    await owe(chen.client, c, b, 100000);
    const ab = { debtorId: a, creditorId: b, amount: 50000 };
    const bc = { debtorId: b, creditorId: c, amount: 50000 };
    expectRpcError(await record(asha.client, a, c, 40000, [ab, bc]), "invalid_legs");
    expectRpcError(await record(asha.client, a, c, 50000, [ab]), "invalid_legs");
    expectRpcError(await record(asha.client, a, b, 50000, [ab, bc]), "invalid_legs");
    expectRpcError(await record(asha.client, a, c, 60000, [{ ...ab, amount: 60000 }, { ...bc, amount: 60000 }]), "suggestion_changed");
    // Someone else's chain can't be recorded in their name.
    expectRpcError(await record(bo.client, b, c, 50000, [ab, bc]), "invalid_legs");
    expect((await simplification(asha.client, h)).debts).toHaveLength(2);
  });

  it("refuses circles and more than the payer owes, or the recipient is owed, overall", async () => {
    const { a, b, c } = await flat("Circle flat");
    await owe(bo.client, b, a, 100000); // Asha owes Bo ₹500
    await owe(chen.client, c, b, 100000); // Bo owes Chen ₹500
    await owe(asha.client, a, c, 60000); // Chen owes Asha ₹300: Asha owes ₹200 overall, Chen is owed ₹200
    const ab = { debtorId: a, creditorId: b, amount: 50000 };
    const bc = { debtorId: b, creditorId: c, amount: 50000 };
    // Adds up, but sweeps the circle Asha → Bo → Chen → Asha into Asha's payment.
    expectRpcError(await record(asha.client, a, c, 20000, [ab, bc, { debtorId: c, creditorId: a, amount: 30000 }]), "invalid_legs");
    // A valid chain, but more than Asha owes overall.
    expectRpcError(await record(asha.client, a, c, 50000, [ab, bc]), "suggestion_changed");
    const fits = await record(asha.client, a, c, 20000, [
      { ...ab, amount: 20000 },
      { ...bc, amount: 20000 },
    ]);
    expect(fits.error).toBeNull();
  });

  it("rejection or withdrawal frees the amounts again and changes no balance", async () => {
    const { h, a, b, c } = await flat("Undo flat");
    await owe(bo.client, b, a, 100000);
    await owe(chen.client, c, b, 100000);
    const [transfer] = plan(await simplification(asha.client, h));

    const first = (await record(asha.client, a, c, 50000, transfer.legs)).data as string;
    expectRpcError(await asha.client.rpc("reject_simplified_repayment", { p_actor: a, p_repayment: first, p_reason: null }), "not_recipient");
    const rejected = await chen.client.rpc("reject_simplified_repayment", { p_actor: c, p_repayment: first, p_reason: "Nothing arrived" });
    expect(rejected.data).toEqual({ status: "rejected" });
    expect(await owes(asha.client, h, a, b)).toBe(50000);

    const second = (await record(asha.client, a, c, 50000, transfer.legs)).data as string;
    expectRpcError(await chen.client.rpc("cancel_simplified_repayment", { p_actor: c, p_repayment: second }), "not_payer");
    const cancelled = await asha.client.rpc("cancel_simplified_repayment", { p_actor: a, p_repayment: second });
    expect(cancelled.data).toEqual({ status: "cancelled" });
    expect(await chen.client.rpc("confirm_simplified_repayment", { p_actor: c, p_repayment: second })).toMatchObject({
      data: { status: "cancelled" },
    });
    expect(await owes(asha.client, h, b, c)).toBe(50000);
    expect((await asha.client.rpc("record_repayment", { p_actor: a, p_recipient: b, p_amount: 50000 })).error).toBeNull();
  });

  it("is Household Pro: a free Household's direct requests are refused, an outsider sees nothing, archived only reads", async () => {
    const free = await flat("Free flat", { free: true });
    await owe(bo.client, free.b, free.a, 100000);
    await owe(chen.client, free.c, free.b, 100000);
    expectRpcError(await asha.client.rpc("repayment_simplification", { p_household: free.h }), "pro_required");
    expectRpcError(
      await record(asha.client, free.a, free.c, 50000, [
        { debtorId: free.a, creditorId: free.b, amount: 50000 },
        { debtorId: free.b, creditorId: free.c, amount: 50000 },
      ]),
      "pro_required",
    );

    const pro = await flat("Pro flat");
    await owe(bo.client, pro.b, pro.a, 100000);
    await owe(chen.client, pro.c, pro.b, 100000);
    const outsider = await createTestAccount("Outsider");
    expectRpcError(await outsider.client.rpc("repayment_simplification", { p_household: pro.h }), "not_allowed");
    expectRpcError(
      await outsider.client.rpc("record_simplified_repayment", { p_actor: pro.a, p_recipient: pro.c, p_amount: 50000, p_legs: [] }),
      "not_allowed",
    );

    expect((await adminClient().from("households").update({ archived_at: new Date().toISOString() }).eq("id", pro.h)).error).toBeNull();
    const [transfer] = plan(await simplification(asha.client, pro.h));
    expectRpcError(await record(asha.client, pro.a, pro.c, 50000, transfer.legs), "household_archived");
  });
});
