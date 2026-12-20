/**
 * Seam 2: Repayments (Settlements) and Disputes (spec 4, S4-T9), through
 * supabase-js as signed-in test Accounts. Pending repayments against the
 * actionable balance, no duplicate or excessive claims (concurrent ones
 * included), recipient-only confirmation and rejection, partial repayments,
 * reminders that never confirm, Disputes with a reason, the Payer's response,
 * the disputer's resolution or withdrawal, reversal after repayment, and
 * balances that sum to zero.
 * Decisions: docs/specs/01-database-design.md ("Spec 4 decisions: repayments and Disputes").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberNets, pairBalances, repayable, type LedgerEntry } from "@/lib/rules";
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

async function activityKinds(household: string): Promise<string[]> {
  const { data } = await adminClient().from("activity").select("kind").eq("household_id", household).order("id");
  return (data ?? []).map((a) => a.kind);
}

async function notificationKinds(account: TestAccount, household: string): Promise<string[]> {
  const { data, error } = await account.client.from("notifications").select("kind").eq("household_id", household).order("id");
  expect(error).toBeNull();
  return data!.map((n) => n.kind);
}

describe("repayments and Disputes", () => {
  let rahul: TestAccount;
  let maya: TestAccount;
  let priya: TestAccount;

  /** A fresh Household of Rahul, Maya and Priya. */
  async function flat(name: string) {
    const { data: household, error } = await rahul.client.rpc("create_household", { p_name: name });
    expect(error).toBeNull();
    const h = household as string;
    createdHouseholds.push(h);
    const r = await memberId(rahul, h);
    const ids = { h, r, m: "", p: "" };
    for (const [joiner, key] of [[maya, "m"], [priya, "p"]] as const) {
      const invite = await rahul.client.rpc("create_invite", { p_actor: r, p_email: joiner.email });
      expect(invite.error).toBeNull();
      const joined = await joiner.client.rpc("accept_invite", { p_token: (invite.data as { token: string }).token });
      expect(joined.error).toBeNull();
      ids[key] = await memberId(joiner, h);
    }
    return ids;
  }

  async function expense(client: SupabaseClient, actor: string, total: number, participants: string[], description = "Weekly shop") {
    const { data, error } = await client.rpc("record_expense", {
      p_actor: actor,
      p_total: total,
      p_category: "groceries",
      p_description: description,
      p_spent_on: today,
      p_today: today,
      p_split: "equal",
      p_participants: participants,
      p_amounts: null,
        p_currency: "INR",
    });
    expect(error).toBeNull();
    return (data as { expense_id: string }).expense_id;
  }

  async function repay(client: SupabaseClient, actor: string, recipient: string, amount: number, note: string | null = null) {
    return client.rpc("record_repayment", { p_actor: actor, p_recipient: recipient, p_amount: amount, p_note: note });
  }

  async function repaid(client: SupabaseClient, actor: string, recipient: string, amount: number) {
    const result = await repay(client, actor, recipient, amount);
    expect(result.error).toBeNull();
    return result.data as string;
  }

  /** What the first Member owes the second, actionably, after confirmed Settlements. */
  async function owes(client: SupabaseClient, household: string, debtor: string, creditor: string) {
    const balance = pairBalances(await ledger(client, household)).find((b) => b.debtorId === debtor && b.creditorId === creditor);
    return balance?.amount ?? 0;
  }

  beforeAll(async () => {
    rahul = await createTestAccount("Rahul");
    maya = await createTestAccount("Maya");
    priya = await createTestAccount("Priya");
  });

  afterAll(async () => {
    if (createdHouseholds.length) {
      const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
      expect(error).toBeNull();
    }
    await deleteTestAccounts();
  });

  it("changes the balance only when the recipient confirms, once, and partial repayments settle in stages", async () => {
    const { h, r, m, p } = await flat("Repayment flat");
    await expense(rahul.client, r, 30000, [r, m, p]);
    expect(await owes(maya.client, h, m, r)).toBe(10000);

    const first = await repaid(maya.client, m, r, 4000);
    // Pending: nothing changes yet, and it isn't spending.
    expect(await owes(maya.client, h, m, r)).toBe(10000);
    const { data: expenses } = await maya.client.from("expenses").select("id").eq("household_id", h);
    expect(expenses).toHaveLength(1);

    // Only the recipient confirms.
    expectRpcError(await maya.client.rpc("confirm_repayment", { p_actor: m, p_repayment: first }), "not_recipient");
    expectRpcError(await priya.client.rpc("confirm_repayment", { p_actor: p, p_repayment: first }), "not_recipient");
    const confirmed = await rahul.client.rpc("confirm_repayment", { p_actor: r, p_repayment: first });
    expect(confirmed.error).toBeNull();
    expect(confirmed.data).toEqual({ status: "confirmed" });
    expect(await owes(maya.client, h, m, r)).toBe(6000);

    // Confirming again changes nothing.
    const again = await rahul.client.rpc("confirm_repayment", { p_actor: r, p_repayment: first });
    expect(again.data).toEqual({ status: "confirmed" });
    expect(await owes(maya.client, h, m, r)).toBe(6000);

    // The rest, in a second partial repayment.
    const second = await repaid(maya.client, m, r, 6000);
    await rahul.client.rpc("confirm_repayment", { p_actor: r, p_repayment: second });
    expect(await owes(maya.client, h, m, r)).toBe(0);
    expect(await owes(priya.client, h, p, r)).toBe(10000);

    const entries = await ledger(priya.client, h);
    expect(entries.filter((e) => e.source === "settlement")).toHaveLength(2);
    const nets = memberNets(pairBalances(entries));
    expect(Object.values(nets).reduce((a, b) => a + b, 0)).toBe(0);
    expect(nets[r]).toBe(10000);

    expect(await activityKinds(h)).toEqual(
      expect.arrayContaining(["repayment_recorded", "repayment_confirmed"]),
    );
    expect(await notificationKinds(rahul, h)).toContain("repayment_recorded");
    expect(await notificationKinds(maya, h)).toContain("repayment_confirmed");
  });

  it("refuses repayments above what is owed, counting pending ones, and duplicates of a pending one", async () => {
    const { h, r, m, p } = await flat("Excess flat");
    await expense(rahul.client, r, 30000, [r, m, p]);

    expectRpcError(await repay(maya.client, m, r, 10001), "exceeds_balance");
    expectRpcError(await repay(maya.client, m, r, 0), "invalid_amount");
    expectRpcError(await repay(maya.client, m, m, 100), "invalid_recipient");
    // Rahul owes Maya nothing.
    expectRpcError(await repay(rahul.client, r, m, 100), "exceeds_balance");
    expectRpcError(await repay(maya.client, m, r, 100, "x".repeat(201)), "invalid_note");

    await repaid(maya.client, m, r, 3000);
    expectRpcError(await repay(maya.client, m, r, 3000), "duplicate_repayment");
    expectRpcError(await repay(maya.client, m, r, 7001), "exceeds_balance");
    await repaid(maya.client, m, r, 7000);
    expectRpcError(await repay(maya.client, m, r, 1), "exceeds_balance");

    const { data: pending } = await maya.client
      .from("settlements")
      .select("payer_id, recipient_id, amount_minor")
      .eq("household_id", h)
      .eq("status", "pending");
    const suggestion = repayable(
      pairBalances(await ledger(maya.client, h)),
      pending!.map((s) => ({ payerId: s.payer_id, recipientId: s.recipient_id, amount: s.amount_minor })),
      m,
      r,
    );
    expect(suggestion).toBe(0);
  });

  it("lets only one of two concurrent claims for the whole balance through", async () => {
    const { r, m, p } = await flat("Race flat");
    await expense(rahul.client, r, 30000, [r, m, p]);
    const other = await maya.newClient();
    const results = await Promise.all([repay(maya.client, m, r, 10000, "bank"), repay(other, m, r, 10000, "cash")]);
    expect(results.filter((x) => x.error === null)).toHaveLength(1);
    expect(results.filter((x) => x.error?.message === "duplicate_repayment" || x.error?.message === "exceeds_balance")).toHaveLength(1);
  });

  it("lets the recipient reject a repayment and the payer cancel one, leaving the balance as it was", async () => {
    const { h, r, m, p } = await flat("Reject flat");
    await expense(rahul.client, r, 30000, [r, m, p]);
    const claim = await repaid(maya.client, m, r, 10000);

    expectRpcError(await maya.client.rpc("reject_repayment", { p_actor: m, p_repayment: claim, p_reason: null }), "not_recipient");
    const rejected = await rahul.client.rpc("reject_repayment", { p_actor: r, p_repayment: claim, p_reason: "Not received yet" });
    expect(rejected.data).toEqual({ status: "rejected" });
    expect(await owes(maya.client, h, m, r)).toBe(10000);
    // A rejected one can't be confirmed later.
    const late = await rahul.client.rpc("confirm_repayment", { p_actor: r, p_repayment: claim });
    expect(late.data).toEqual({ status: "rejected" });
    expect(await owes(maya.client, h, m, r)).toBe(10000);

    // Nothing pending now, so the same amount can be claimed again, then cancelled by its payer only.
    const retry = await repaid(maya.client, m, r, 10000);
    expectRpcError(await rahul.client.rpc("cancel_repayment", { p_actor: r, p_repayment: retry }), "not_payer");
    const cancelled = await maya.client.rpc("cancel_repayment", { p_actor: m, p_repayment: retry });
    expect(cancelled.data).toEqual({ status: "cancelled" });
    const after = await rahul.client.rpc("confirm_repayment", { p_actor: r, p_repayment: retry });
    expect(after.data).toEqual({ status: "cancelled" });
    expect(await owes(maya.client, h, m, r)).toBe(10000);
    expect(await activityKinds(h)).toEqual(expect.arrayContaining(["repayment_rejected", "repayment_cancelled"]));
    expect(await notificationKinds(maya, h)).toContain("repayment_rejected");
  });

  it("sends a reminder that never confirms the repayment, at most once a day", async () => {
    const { h, r, m, p } = await flat("Reminder flat");
    await expense(rahul.client, r, 30000, [r, m, p]);
    const claim = await repaid(maya.client, m, r, 5000);

    expectRpcError(await rahul.client.rpc("remind_repayment", { p_actor: r, p_repayment: claim }), "not_payer");
    const reminded = await maya.client.rpc("remind_repayment", { p_actor: m, p_repayment: claim });
    expect(reminded.error).toBeNull();
    expect(reminded.data).toEqual({ status: "reminded" });
    expectRpcError(await maya.client.rpc("remind_repayment", { p_actor: m, p_repayment: claim }), "reminded_recently");

    const { data } = await rahul.client.from("settlements").select("status").eq("id", claim).single();
    expect(data!.status).toBe("pending");
    expect(await owes(maya.client, h, m, r)).toBe(10000);
    expect((await notificationKinds(rahul, h)).filter((k) => k === "repayment_reminded")).toHaveLength(1);
  });

  it("keeps confirmed Settlements when the Payer corrects or reverses the expense, showing the credit", async () => {
    const { h, r, m, p } = await flat("Reversal flat");
    const shop = await expense(rahul.client, r, 30000, [r, m, p]);
    const claim = await repaid(maya.client, m, r, 10000);
    await rahul.client.rpc("confirm_repayment", { p_actor: r, p_repayment: claim });
    expect(await owes(maya.client, h, m, r)).toBe(0);

    const edited = await rahul.client.rpc("edit_expense", {
      p_actor: r,
      p_expense: shop,
      p_version: 1,
      p_total: 18000,
      p_category: "groceries",
      p_description: "Weekly shop",
      p_spent_on: today,
      p_split: "equal",
      p_participants: [r, m, p],
      p_amounts: null,
      p_today: today,
      p_reason: "Returned some items",
    });
    expect(edited.error).toBeNull();
    // Maya's Share is now 6000 but she repaid 10000: Rahul owes her 4000.
    expect(await owes(maya.client, h, r, m)).toBe(4000);

    const reversed = await rahul.client.rpc("reverse_expense", { p_actor: r, p_expense: shop, p_version: 2, p_reason: "Entered twice" });
    expect(reversed.error).toBeNull();
    expect(await owes(maya.client, h, r, m)).toBe(10000);
    expect(await owes(priya.client, h, p, r)).toBe(0);
    const nets = memberNets(pairBalances(await ledger(priya.client, h)));
    expect(Object.values(nets).reduce((a, b) => a + b, 0)).toBe(0);
    // Rahul can repay the credit.
    await repaid(rahul.client, r, m, 10000);
  });

  it("confirms a pending repayment even after the debt shrank, leaving a credit", async () => {
    const { h, r, m, p } = await flat("Late confirm flat");
    const shop = await expense(rahul.client, r, 30000, [r, m, p]);
    const claim = await repaid(maya.client, m, r, 10000);
    await rahul.client.rpc("reverse_expense", { p_actor: r, p_expense: shop, p_version: 1, p_reason: "Wrong flat" });
    const confirmed = await rahul.client.rpc("confirm_repayment", { p_actor: r, p_repayment: claim });
    expect(confirmed.data).toEqual({ status: "confirmed" });
    expect(await owes(maya.client, h, r, m)).toBe(10000);
  });

  describe("a Dispute", () => {
    it("keeps the expense out of the actionable balance until the disputer confirms it's resolved", async () => {
      const { h, r, m, p } = await flat("Dispute flat");
      const shop = await expense(rahul.client, r, 30000, [r, m, p]);
      await expense(rahul.client, r, 3000, [r, m, p], "Milk");

      expectRpcError(await maya.client.rpc("open_dispute", { p_actor: m, p_expense: shop, p_reason: " " }), "reason_required");
      expectRpcError(await rahul.client.rpc("open_dispute", { p_actor: r, p_expense: shop, p_reason: "Mine" }), "not_participant");
      const opened = await maya.client.rpc("open_dispute", { p_actor: m, p_expense: shop, p_reason: "I was away that week" });
      expect(opened.error).toBeNull();
      const dispute = opened.data as string;
      expectRpcError(await maya.client.rpc("open_dispute", { p_actor: m, p_expense: shop, p_reason: "Again" }), "already_disputed");

      // The whole expense is disputed, for everyone in it; the milk stays actionable.
      const entries = await ledger(priya.client, h);
      expect(entries.filter((e) => e.sourceId === shop).every((e) => e.disputed)).toBe(true);
      const mayaPair = pairBalances(entries).find((b) => b.debtorId === m)!;
      expect(mayaPair).toMatchObject({ creditorId: r, amount: 1000, disputedAmount: 10000 });
      expect(await owes(priya.client, h, p, r)).toBe(1000);
      // Disputed amounts can't be claimed as repaid.
      expectRpcError(await repay(priya.client, p, r, 1001), "exceeds_balance");
      expect(Object.values(memberNets(pairBalances(entries))).reduce((a, b) => a + b, 0)).toBe(0);

      // Only the Payer responds; only the disputer resolves or withdraws.
      expectRpcError(await priya.client.rpc("respond_dispute", { p_actor: p, p_dispute: dispute, p_response: "Hm" }), "not_payer");
      const response = await rahul.client.rpc("respond_dispute", {
        p_actor: r,
        p_dispute: dispute,
        p_response: "You still ate from it",
      });
      expect(response.error).toBeNull();
      expectRpcError(await rahul.client.rpc("resolve_dispute", { p_actor: r, p_dispute: dispute }), "not_disputer");
      // A response alone settles nothing.
      expect((await ledger(priya.client, h)).filter((e) => e.sourceId === shop).every((e) => e.disputed)).toBe(true);

      const resolved = await maya.client.rpc("resolve_dispute", { p_actor: m, p_dispute: dispute });
      expect(resolved.data).toEqual({ status: "resolved" });
      expect(await owes(priya.client, h, m, r)).toBe(11000);
      const { data } = await maya.client.from("disputes").select("status, reason, response").eq("id", dispute).single();
      expect(data).toEqual({ status: "resolved", reason: "I was away that week", response: "You still ate from it" });

      expect(await activityKinds(h)).toEqual(expect.arrayContaining(["dispute_opened", "dispute_responded", "dispute_resolved"]));
      expect(await notificationKinds(rahul, h)).toContain("dispute_opened");
      expect(await notificationKinds(maya, h)).toContain("dispute_responded");
    });

    it("stays open through a correction until withdrawn, and is voided when the expense is reversed", async () => {
      const { h, r, m, p } = await flat("Correction flat");
      const shop = await expense(rahul.client, r, 30000, [r, m, p]);
      const first = (await maya.client.rpc("open_dispute", { p_actor: m, p_expense: shop, p_reason: "Too much" })).data as string;
      const edited = await rahul.client.rpc("edit_expense", {
        p_actor: r,
        p_expense: shop,
        p_version: 1,
        p_total: 24000,
        p_category: "groceries",
        p_description: "Weekly shop",
        p_spent_on: today,
        p_split: "equal",
        p_participants: [r, m, p],
        p_amounts: null,
        p_today: today,
        p_reason: "Maya was right",
      });
      expect(edited.error).toBeNull();
      const { data: open } = await maya.client.from("disputes").select("status").eq("id", first).single();
      expect(open!.status).toBe("open");
      expect((await ledger(maya.client, h)).filter((e) => e.sourceId === shop).every((e) => e.disputed)).toBe(true);

      const withdrawn = await maya.client.rpc("withdraw_dispute", { p_actor: m, p_dispute: first });
      expect(withdrawn.data).toEqual({ status: "withdrawn" });
      expect(await owes(maya.client, h, m, r)).toBe(8000);

      const second = (await priya.client.rpc("open_dispute", { p_actor: p, p_expense: shop, p_reason: "Not mine" })).data as string;
      await rahul.client.rpc("reverse_expense", { p_actor: r, p_expense: shop, p_version: 2, p_reason: "Start again" });
      const { data: voided } = await priya.client.from("disputes").select("status").eq("id", second).single();
      expect(voided!.status).toBe("voided");
      expectRpcError(await maya.client.rpc("open_dispute", { p_actor: m, p_expense: shop, p_reason: "Late" }), "expense_reversed");
      const late = await priya.client.rpc("resolve_dispute", { p_actor: p, p_dispute: second });
      expect(late.data).toEqual({ status: "voided" });
    });
  });

  it("hides repayments and Disputes from other Households' Members", async () => {
    const { h, r, m, p } = await flat("Private flat");
    const shop = await expense(rahul.client, r, 30000, [r, m, p]);
    await repaid(maya.client, m, r, 1000);
    await maya.client.rpc("open_dispute", { p_actor: m, p_expense: shop, p_reason: "Hm" });
    const outsider = await createTestAccount("Outsider");
    const { data: settlements } = await outsider.client.from("settlements").select("id").eq("household_id", h);
    const { data: disputes } = await outsider.client.from("disputes").select("id").eq("household_id", h);
    expect(settlements).toEqual([]);
    expect(disputes).toEqual([]);
    expectRpcError(await outsider.client.rpc("record_repayment", { p_actor: m, p_recipient: r, p_amount: 1, p_note: null }), "not_allowed");
  });
});
