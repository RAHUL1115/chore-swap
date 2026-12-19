/**
 * Seam 2: Shared expenses and balances (spec 4, S4-T8), through supabase-js as
 * signed-in test Accounts. Household currency locked by the first expense,
 * integer minor units, equal and exact splits, Payer-only edits and reversals
 * with revisions and optimistic concurrency, historical visibility without
 * inherited liability, consent before a later joiner is added, and balances
 * that sum to zero.
 * Decisions: docs/specs/01-database-design.md ("Spec 4 decisions: shared expenses").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pairBalances, type LedgerEntry } from "@/lib/rules";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

const createdHouseholds: string[] = [];
const today = serverToday();

function daysAgo(n: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

async function createHousehold(client: SupabaseClient, name: string): Promise<string> {
  const { data, error } = await client.rpc("create_household", { p_name: name });
  expect(error).toBeNull();
  createdHouseholds.push(data as string);
  return data as string;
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

async function addMember(inviter: TestAccount, inviterMember: string, joiner: TestAccount, household: string) {
  const invite = await inviter.client.rpc("create_invite", { p_actor: inviterMember, p_email: joiner.email });
  expect(invite.error).toBeNull();
  const joined = await joiner.client.rpc("accept_invite", { p_token: (invite.data as { token: string }).token });
  expect(joined.error).toBeNull();
  return memberId(joiner, household);
}

/** Moves a membership's start back in time, as if they had joined then. */
async function joinedOn(member: string, day: string) {
  const { error } = await adminClient().from("members").update({ created_at: `${day}T08:00:00Z` }).eq("id", member);
  expect(error).toBeNull();
}

interface ExpenseInput {
  total: number;
  participants: string[];
  amounts?: number[];
  split?: "equal" | "exact";
  spentOn?: string;
  description?: string;
  category?: string;
}

function recordArgs(actor: string, input: ExpenseInput) {
  return {
    p_actor: actor,
    p_total: input.total,
    p_category: input.category ?? "groceries",
    p_description: input.description ?? "Weekly shop",
    p_spent_on: input.spentOn ?? today,
    p_today: today,
    p_split: input.split ?? (input.amounts ? "exact" : "equal"),
    p_participants: input.participants,
    p_amounts: input.amounts ?? null,
    p_currency: "INR",
  };
}

async function record(client: SupabaseClient, actor: string, input: ExpenseInput) {
  const { data, error } = await client.rpc("record_expense", recordArgs(actor, input));
  expect(error).toBeNull();
  return data as { status: string; expense_id?: string; proposal_id?: string };
}

function editArgs(actor: string, expense: string, version: number, input: ExpenseInput, reason: string) {
  // A correction keeps the expense's own currency: no p_currency.
  const { p_actor, p_today, p_currency: _currency, ...rest } = recordArgs(actor, input);
  void _currency;
  return { p_actor, p_expense: expense, p_version: version, ...rest, p_today, p_reason: reason };
}

async function shares(client: SupabaseClient, expense: string) {
  const { data, error } = await client
    .from("expense_shares")
    .select("member_id, amount_minor")
    .eq("expense_id", expense)
    .order("position");
  expect(error).toBeNull();
  return data!.map((s) => [s.member_id, s.amount_minor]);
}

async function ledger(client: SupabaseClient, household: string): Promise<LedgerEntry[]> {
  const { data, error } = await client
    .from("ledger_entries")
    .select("source, source_id, debtor_id, creditor_id, amount_minor, occurred_on, disputed")
    .eq("household_id", household);
  expect(error).toBeNull();
  return data!.map((e) => ({
    source: e.source,
    sourceId: e.source_id,
    debtorId: e.debtor_id,
    creditorId: e.creditor_id,
    amount: e.amount_minor,
    occurredOn: e.occurred_on,
    disputed: e.disputed,
  }));
}

async function activityKinds(household: string): Promise<string[]> {
  const { data } = await adminClient().from("activity").select("kind").eq("household_id", household).order("id");
  return (data ?? []).map((a) => a.kind);
}

describe("shared expenses", () => {
  let rahul: TestAccount;
  let maya: TestAccount;
  let priya: TestAccount;
  let sam: TestAccount;
  let flat: string;
  let r: string;
  let m: string;
  let p: string;

  beforeAll(async () => {
    rahul = await createTestAccount("Rahul");
    maya = await createTestAccount("Maya");
    priya = await createTestAccount("Priya");
    sam = await createTestAccount("Sam");
    flat = await createHousehold(rahul.client, "Expense flat");
    r = await memberId(rahul, flat);
    m = await addMember(rahul, r, maya, flat);
    p = await addMember(rahul, r, priya, flat);
    // Everyone has been here for a while, so backdated expenses need no consent.
    for (const id of [r, m, p]) await joinedOn(id, daysAgo(60));
  });

  afterAll(async () => {
    if (createdHouseholds.length) {
      const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
      expect(error).toBeNull();
    }
    await deleteTestAccounts();
  });

  it("starts in INR, can change currency before the first expense and locks it after", async () => {
    const { data: before } = await rahul.client.from("households").select("currency").eq("id", flat).single();
    expect(before!.currency).toBe("INR");

    expectRpcError(await maya.client.rpc("set_household_currency", { p_actor: m, p_currency: "XYZ" }), "invalid_currency");
    expect((await maya.client.rpc("set_household_currency", { p_actor: m, p_currency: "USD" })).error).toBeNull();
    expect((await maya.client.rpc("set_household_currency", { p_actor: m, p_currency: "INR" })).error).toBeNull();

    const first = await record(rahul.client, r, { total: 10000, participants: [r, m, p] });
    expect(first.status).toBe("recorded");
    const { data: expense } = await rahul.client.from("expenses").select("currency").eq("id", first.expense_id!).single();
    expect(expense!.currency).toBe("INR");

    expectRpcError(await maya.client.rpc("set_household_currency", { p_actor: m, p_currency: "USD" }), "currency_locked");
    expect(await activityKinds(flat)).toContain("currency_set");
  });

  it("splits equally in joining order whatever order the participants are given: ₹100 among three is 33.34, 33.33, 33.33", async () => {
    const { expense_id } = await record(rahul.client, r, { total: 10000, participants: [p, m, r] });
    expect(await shares(maya.client, expense_id!)).toEqual([
      [r, 3334],
      [m, 3333],
      [p, 3333],
    ]);
  });

  it("records exact Shares that sum to the total and refuses ones that don't", async () => {
    expectRpcError(
      await rahul.client.rpc("record_expense", recordArgs(r, { total: 1000, participants: [r, m], amounts: [600, 300] })),
      "shares_mismatch",
    );
    expectRpcError(
      await rahul.client.rpc("record_expense", recordArgs(r, { total: 1000, participants: [r, m], amounts: [1100, -100] })),
      "invalid_share",
    );
    expectRpcError(await rahul.client.rpc("record_expense", recordArgs(r, { total: 0, participants: [r, m] })), "invalid_amount");
    expectRpcError(
      await rahul.client.rpc("record_expense", recordArgs(r, { total: 1000, participants: [r, r] })),
      "invalid_participant",
    );
    expectRpcError(
      await rahul.client.rpc("record_expense", recordArgs(r, { total: 1000, participants: [m], spentOn: daysAgo(-3) })),
      "invalid_date",
    );

    const { expense_id } = await record(rahul.client, r, { total: 1000, participants: [m, p], amounts: [700, 300] });
    expect(await shares(rahul.client, expense_id!)).toEqual([
      [m, 700],
      [p, 300],
    ]);
  });

  it("lets only the Payer record as themselves, edit and reverse, with reasons and revisions", async () => {
    expectRpcError(await maya.client.rpc("record_expense", recordArgs(r, { total: 500, participants: [r, m] })), "not_allowed");

    const { expense_id } = await record(rahul.client, r, { total: 900, participants: [r, m, p], description: "Milk" });
    const id = expense_id!;
    expectRpcError(
      await maya.client.rpc("edit_expense", editArgs(m, id, 1, { total: 300, participants: [r, m, p] }, "cheaper")),
      "not_payer",
    );
    expectRpcError(
      await rahul.client.rpc("edit_expense", editArgs(r, id, 1, { total: 600, participants: [r, m, p] }, "  ")),
      "reason_required",
    );

    const edited = await rahul.client.rpc(
      "edit_expense",
      editArgs(r, id, 1, { total: 600, participants: [r, m, p], description: "Milk" }, "Receipt said 6"),
    );
    expect(edited.error).toBeNull();
    expect(edited.data).toMatchObject({ status: "edited", version: 2 });
    expect(await shares(rahul.client, id)).toEqual([
      [r, 200],
      [m, 200],
      [p, 200],
    ]);

    // The second tab still has version 1: its change is refused, not silently applied.
    expectRpcError(
      await rahul.client.rpc("edit_expense", editArgs(r, id, 1, { total: 700, participants: [r, m, p] }, "again")),
      "stale_expense",
    );

    const { data: revisions } = await priya.client
      .from("expense_revisions")
      .select("version, kind, reason, snapshot")
      .eq("expense_id", id)
      .order("version");
    expect(revisions!.map((v) => [v.version, v.kind, v.reason])).toEqual([
      [1, "recorded", null],
      [2, "edited", "Receipt said 6"],
    ]);
    expect((revisions![0].snapshot as { total: number }).total).toBe(900);

    const { data: log } = await priya.client
      .from("activity")
      .select("kind, summary")
      .eq("household_id", flat)
      .eq("kind", "expense_edited");
    expect(log!.at(-1)!.summary).toContain("Receipt said 6");

    expectRpcError(await maya.client.rpc("reverse_expense", { p_actor: m, p_expense: id, p_version: 2, p_reason: "x" }), "not_payer");
    const reversed = await rahul.client.rpc("reverse_expense", {
      p_actor: r,
      p_expense: id,
      p_version: 2,
      p_reason: "Returned it",
    });
    expect(reversed.error).toBeNull();
    expect((await ledger(maya.client, flat)).some((e) => e.sourceId === id)).toBe(false);
    expectRpcError(
      await rahul.client.rpc("edit_expense", editArgs(r, id, 3, { total: 700, participants: [r, m] }, "oops")),
      "expense_reversed",
    );
    expect(await activityKinds(flat)).toEqual(expect.arrayContaining(["expense_added", "expense_edited", "expense_reversed"]));
  });

  it("refuses one of two concurrent edits of the same version", async () => {
    const { expense_id } = await record(rahul.client, r, { total: 1200, participants: [r, m] });
    const second = await rahul.newClient();
    const results = await Promise.all([
      rahul.client.rpc("edit_expense", editArgs(r, expense_id!, 1, { total: 1000, participants: [r, m] }, "tab one")),
      second.rpc("edit_expense", editArgs(r, expense_id!, 1, { total: 1400, participants: [r, m] }, "tab two")),
    ]);
    expect(results.filter((x) => x.error === null)).toHaveLength(1);
    expect(results.filter((x) => x.error?.message === "stale_expense")).toHaveLength(1);
  });

  it("nets each pair's balance from its source items, and all balances sum to zero", async () => {
    const entries = await ledger(priya.client, flat);
    const balances = pairBalances(entries);
    const nets = new Map<string, number>();
    for (const b of balances) {
      nets.set(b.creditorId, (nets.get(b.creditorId) ?? 0) + b.amount);
      nets.set(b.debtorId, (nets.get(b.debtorId) ?? 0) - b.amount);
      expect(b.amount).toBeGreaterThan(0);
      expect(b.items.length).toBeGreaterThan(0);
    }
    expect([...nets.values()].reduce((a, b) => a + b, 0)).toBe(0);
    // Nobody owes themselves: the Payer's own Share is not a debt.
    expect(entries.every((e) => e.debtorId !== e.creditorId)).toBe(true);
  });

  describe("a later joiner", () => {
    let s: string;
    let olderExpense: string;

    beforeAll(async () => {
      olderExpense = (await record(rahul.client, r, { total: 3000, participants: [r, m, p], description: "Internet", spentOn: daysAgo(10) }))
        .expense_id!;
      s = await addMember(rahul, r, sam, flat);
    });

    it("sees earlier expenses without owing anything for them", async () => {
      const { data } = await sam.client.from("expenses").select("id").eq("id", olderExpense);
      expect(data).toHaveLength(1);
      expect((await ledger(sam.client, flat)).some((e) => e.debtorId === s)).toBe(false);
    });

    it("is charged for an older expense only after consenting to the proposed Share", async () => {
      const proposed = await rahul.client.rpc(
        "edit_expense",
        editArgs(r, olderExpense, 1, { total: 3000, participants: [r, m, p, s], spentOn: daysAgo(10), description: "Internet" }, "Sam uses it too"),
      );
      expect(proposed.error).toBeNull();
      const first = proposed.data as { status: string; proposal_id: string };
      expect(first.status).toBe("awaiting_consent");
      // Nothing changes until Sam agrees.
      expect(await shares(rahul.client, olderExpense)).toHaveLength(3);
      const { data: notices } = await sam.client.from("notifications").select("kind").eq("household_id", flat);
      expect(notices!.map((n) => n.kind)).toContain("expense_proposed");

      // Only the later joiner answers.
      expectRpcError(
        await maya.client.rpc("respond_expense_proposal", { p_actor: m, p_proposal: first.proposal_id, p_accept: true }),
        "proposal_not_found",
      );

      // The Payer changes the proposal: the old one is superseded and needs no answer.
      const changed = await rahul.client.rpc(
        "edit_expense",
        editArgs(
          r,
          olderExpense,
          1,
          { total: 3000, participants: [r, m, p, s], amounts: [900, 900, 900, 300], spentOn: daysAgo(10), description: "Internet" },
          "Sam joined late, smaller Share",
        ),
      );
      const second = changed.data as { status: string; proposal_id: string };
      expect(second.status).toBe("awaiting_consent");
      const late = await sam.client.rpc("respond_expense_proposal", { p_actor: s, p_proposal: first.proposal_id, p_accept: true });
      expect(late.data).toMatchObject({ status: "superseded" });

      const agreed = await sam.client.rpc("respond_expense_proposal", { p_actor: s, p_proposal: second.proposal_id, p_accept: true });
      expect(agreed.error).toBeNull();
      expect(agreed.data).toMatchObject({ status: "applied" });
      expect(await shares(rahul.client, olderExpense)).toEqual([
        [r, 900],
        [m, 900],
        [p, 900],
        [s, 300],
      ]);
      const sams = (await ledger(sam.client, flat)).filter((e) => e.debtorId === s);
      expect(sams.map((e) => e.amount)).toEqual([300]);
    });

    it("holds a new backdated expense that includes them until they agree, and drops it if they decline", async () => {
      const held = await record(rahul.client, r, { total: 800, participants: [r, s], spentOn: daysAgo(20), description: "Old cleaner" });
      expect(held.status).toBe("awaiting_consent");
      expect(held.expense_id).toBeUndefined();
      const declined = await sam.client.rpc("respond_expense_proposal", { p_actor: s, p_proposal: held.proposal_id, p_accept: false });
      expect(declined.data).toMatchObject({ status: "declined" });
      const { data } = await rahul.client.from("expenses").select("id").eq("description", "Old cleaner");
      expect(data).toHaveLength(0);

      // Today's expense needs no consent.
      expect((await record(rahul.client, r, { total: 800, participants: [r, s] })).status).toBe("recorded");
      expect(await activityKinds(flat)).toEqual(
        expect.arrayContaining(["expense_proposed", "expense_consent_given", "expense_consent_declined"]),
      );
    });
  });

  it("shows a Former Member only the expenses behind their open balances", async () => {
    const { error } = await adminClient().from("members").update({ left_at: new Date().toISOString(), left_reason: "left" }).eq("id", p);
    expect(error).toBeNull();
    // S4-T10: only expenses Priya paid or has a Share in stay visible while something is open.
    const { data } = await priya.client.from("expenses").select("id").eq("household_id", flat);
    const { data: hers } = await adminClient()
      .from("expense_shares")
      .select("expense_id")
      .eq("household_id", flat)
      .eq("member_id", p)
      .gt("amount_minor", 0);
    const { data: paid } = await adminClient().from("expenses").select("id").eq("household_id", flat).eq("payer_id", p);
    const allowed = new Set([...(hers ?? []).map((s) => s.expense_id), ...(paid ?? []).map((e) => e.id)]);
    for (const e of data ?? []) expect(allowed.has(e.id)).toBe(true);
    expectRpcError(await priya.client.rpc("record_expense", recordArgs(p, { total: 100, participants: [p] })), "not_allowed");
    expectRpcError(await rahul.client.rpc("record_expense", recordArgs(r, { total: 100, participants: [r, p] })), "invalid_participant");
  });
});
