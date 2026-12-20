/**
 * Seam 2: Former Members settling what's still open (spec 4, S4-T10, ADR 0002),
 * through supabase-js as signed-in test Accounts. Both parties leave with an
 * open Dispute: each keeps a limited view of only their open items, sees no
 * unrelated data by direct query or live update, can't increase anyone's
 * liability, settles through repayments and Dispute resolution, loses access
 * once everything between them closes, and rejoins as the same Member. A
 * departed Payer may only lower open Shares or reverse, archived or not.
 * Decisions: docs/specs/01-database-design.md ("Spec 4 decisions: Former Member settlements").
 */
import type { RealtimePostgresChangesPayload, SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

type Change = RealtimePostgresChangesPayload<Record<string, unknown>>;

const createdHouseholds: string[] = [];
const today = serverToday();

interface Housemate {
  account: TestAccount;
  member: string;
}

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

async function expense(who: Housemate, total: number, participants: string[], description: string, amounts: number[] | null = null) {
  const { data, error } = await who.account.client.rpc("record_expense", {
    p_actor: who.member,
    p_total: total,
    p_category: "groceries",
    p_description: description,
    p_spent_on: today,
    p_today: today,
    p_split: amounts ? "exact" : "equal",
    p_participants: participants,
    p_amounts: amounts,
    p_currency: "INR",
  });
  expect(error).toBeNull();
  return (data as { expense_id: string }).expense_id;
}

async function leave(who: Housemate) {
  const { error } = await who.account.client.rpc("leave_household", { p_actor: who.member });
  expect(error).toBeNull();
}

async function rows(client: SupabaseClient, table: string, household: string) {
  const { data, error } = await client.from(table).select("*").eq("household_id", household);
  expect(error).toBeNull();
  return data as Record<string, unknown>[];
}

async function ledger(client: SupabaseClient, household: string) {
  const { data, error } = await client
    .from("ledger_entries")
    .select("source, source_id, debtor_id, creditor_id, amount_minor, disputed")
    .eq("household_id", household);
  expect(error).toBeNull();
  return data!;
}

/** Subscribes as the settle-up view does, resolving once Realtime is listening to the database. */
async function subscribe(client: SupabaseClient, household: string, changes: Change[]) {
  await client.realtime.setAuth();
  const filter = `household_id=eq.${household}`;
  await new Promise<void>((resolve, reject) => {
    client
      .channel(`test-former:${household}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "expenses", filter }, (c) => changes.push(c as Change))
      .on("postgres_changes", { event: "*", schema: "public", table: "settlements", filter }, (c) => changes.push(c as Change))
      .on("postgres_changes", { event: "*", schema: "public", table: "disputes", filter }, (c) => changes.push(c as Change))
      .on("postgres_changes", { event: "*", schema: "public", table: "expense_proposals", filter }, (c) =>
        changes.push(c as Change),
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "members", filter }, (c) => changes.push(c as Change))
      .on("postgres_changes", { event: "*", schema: "public", table: "chores", filter }, (c) => changes.push(c as Change))
      .on("postgres_changes", { event: "*", schema: "public", table: "activity", filter }, (c) => changes.push(c as Change))
      .on("system", {}, (m: { extension?: string; status?: string }) => {
        if (m.extension === "postgres_changes" && m.status === "ok") resolve();
      })
      .subscribe((status, err) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(err ?? new Error(status));
      });
  });
}

async function waitFor(check: () => boolean, ms = 15_000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out waiting for Realtime changes");
    await new Promise((r) => setTimeout(r, 200));
  }
}

afterAll(async () => {
  for (const account of pool.values()) await account.client.removeAllChannels();
  if (createdHouseholds.length) {
    const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
    expect(error).toBeNull();
  }
  await deleteTestAccounts();
});

describe("Former Members settling open items", () => {
  it("keeps a limited view for both parties who left with an open Dispute, until it is all settled", async () => {
    const { id: h, people } = await household("Settle flat", ["Rahul", "Maya", "Priya"]);
    const [rahul, maya, priya] = people;
    // Rahul paid ₹300 for all three; Priya paid ₹90 for her and Rahul (nothing to do with Maya).
    const shop = await expense(rahul, 30000, [rahul.member, maya.member, priya.member], "Weekly shop");
    const pizza = await expense(priya, 9000, [rahul.member, priya.member], "Pizza");
    const chore = await priya.account.client.rpc("add_chore", {
      p_actor: priya.member,
      p_name: "Bins",
      p_due_date: today,
      p_effort: 1,
      p_assignee: priya.member,
      p_today: today,
    });
    expect(chore.error).toBeNull();
    const opened = await maya.account.client.rpc("open_dispute", { p_actor: maya.member, p_expense: shop, p_reason: "I was away" });
    expect(opened.error).toBeNull();
    const dispute = opened.data as string;

    await leave(maya);
    await leave(rahul);

    // Departure kept the Dispute and every ledger item.
    const { data: kept } = await adminClient().from("disputes").select("status").eq("id", dispute).single();
    expect(kept!.status).toBe("open");

    // Maya: only the Weekly shop, only her own Share, the Dispute; nothing else of the Household.
    const mayaClient = maya.account.client;
    expect((await rows(mayaClient, "expenses", h)).map((e) => e.description)).toEqual(["Weekly shop"]);
    expect((await rows(mayaClient, "expense_shares", h)).map((s) => s.member_id)).toEqual([maya.member]);
    expect(await ledger(mayaClient, h)).toEqual([
      { source: "expense", source_id: shop, debtor_id: maya.member, creditor_id: rahul.member, amount_minor: 10000, disputed: true },
    ]);
    expect((await rows(mayaClient, "disputes", h)).map((d) => d.id)).toEqual([dispute]);
    for (const table of ["households", "members", "chores", "activity", "expense_revisions", "expense_proposals", "settlements"]) {
      const query =
        table === "households"
          ? await mayaClient.from("households").select("id").eq("id", h)
          : await mayaClient.from(table as "members").select("*").eq("household_id", h);
      expect(query.error).toBeNull();
      expect(query.data, table).toEqual([]);
    }
    const listed = await mayaClient.rpc("former_households");
    expect(listed.error).toBeNull();
    expect((listed.data as { id: string }[]).map((x) => x.id)).toEqual([h]);
    const frame = await mayaClient.rpc("former_household", { p_household: h });
    expect(frame.error).toBeNull();
    expect((frame.data as { counterparties: { id: string }[] }).counterparties.map((c) => c.id)).toEqual([rahul.member]);

    // Rahul (both left): his pairs with Maya and Priya, but not Priya's Share of her own Pizza.
    const rahulClient = rahul.account.client;
    expect((await rows(rahulClient, "expenses", h)).map((e) => e.description).sort()).toEqual(["Pizza", "Weekly shop"]);
    const rahulShares = await rows(rahulClient, "expense_shares", h);
    expect(rahulShares.filter((s) => s.expense_id === pizza).map((s) => s.member_id)).toEqual([rahul.member]);
    expect(rahulShares.filter((s) => s.expense_id === shop).map((s) => s.member_id).sort()).toEqual(
      [maya.member, priya.member].sort(),
    );

    // No general membership: no new obligations, no Dispute, no Chores.
    expectRpcError(
      await mayaClient.rpc("open_dispute", { p_actor: maya.member, p_expense: shop, p_reason: "Again" }),
      "not_allowed",
    );
    expectRpcError(
      await rahulClient.rpc("record_expense", {
        p_actor: rahul.member,
        p_total: 1000,
        p_category: "food",
        p_description: "More",
        p_spent_on: today,
        p_today: today,
        p_split: "equal",
        p_participants: [rahul.member, maya.member],
        p_amounts: null,
        p_currency: "INR",
      }),
      "not_allowed",
    );
    expectRpcError(
      await rahulClient.rpc("edit_expense", {
        p_actor: rahul.member,
        p_expense: shop,
        p_version: 1,
        p_total: 36000,
        p_category: "groceries",
        p_description: "Weekly shop",
        p_spent_on: today,
        p_split: "equal",
        p_participants: [rahul.member, maya.member, priya.member],
        p_amounts: null,
        p_today: today,
        p_reason: "More",
      }),
      "not_allowed",
    );
    // No increase in liability: a departed Payer can't raise a Share, and nobody can add a Former Member.
    expectRpcError(
      await rahulClient.rpc("reduce_expense", {
        p_actor: rahul.member,
        p_expense: shop,
        p_version: 1,
        p_participants: [rahul.member, maya.member, priya.member],
        p_amounts: [10000, 12000, 8000],
        p_reason: "Shift it",
      }),
      "not_a_reduction",
    );
    expectRpcError(
      await priya.account.client.rpc("record_expense", {
        p_actor: priya.member,
        p_total: 2000,
        p_category: "food",
        p_description: "Takeaway",
        p_spent_on: today,
        p_today: today,
        p_split: "equal",
        p_participants: [priya.member, maya.member],
        p_amounts: null,
        p_currency: "INR",
      }),
      "invalid_participant",
    );
    expect((await rows(mayaClient, "expense_shares", h)).map((s) => s.amount_minor)).toEqual([10000]);

    // Live updates: Maya hears about her own items only.
    const changes: Change[] = [];
    await subscribe(mayaClient, h, changes);
    await expense(priya, 4000, [priya.member], "Priya's own lunch");
    // Rahul owes Priya ₹45 for the Pizza (her Share of the Weekly shop is disputed).
    const unrelated = await rahulClient.rpc("record_repayment", {
      p_actor: rahul.member,
      p_recipient: priya.member,
      p_amount: 1000,
      p_note: null,
    });
    expect(unrelated.error).toBeNull();
    expect(
      (await rahulClient.rpc("respond_dispute", { p_actor: rahul.member, p_dispute: dispute, p_response: "Receipt's in the drawer" }))
        .error,
    ).toBeNull();
    await waitFor(() => changes.some((c) => c.table === "disputes"));
    await new Promise((r) => setTimeout(r, 1500));
    expect(changes.map((c) => c.table)).toEqual(["disputes"]);
    expect(JSON.stringify(changes)).not.toContain(unrelated.data as string);
    expect(JSON.stringify(changes)).not.toContain("Priya's own lunch");

    // Settling: Maya resolves her Dispute and repays; Rahul confirms.
    const resolved = await mayaClient.rpc("resolve_dispute", { p_actor: maya.member, p_dispute: dispute });
    expect(resolved.data).toEqual({ status: "resolved" });
    const repayment = await mayaClient.rpc("record_repayment", {
      p_actor: maya.member,
      p_recipient: rahul.member,
      p_amount: 10000,
      p_note: "Bank transfer",
    });
    expect(repayment.error).toBeNull();
    const confirmed = await rahulClient.rpc("confirm_repayment", { p_actor: rahul.member, p_repayment: repayment.data as string });
    expect(confirmed.data).toEqual({ status: "confirmed" });

    // Everything between Maya and Rahul is closed: Maya's limited view has ended.
    for (const table of ["expenses", "expense_shares", "settlements", "disputes"]) {
      expect(await rows(mayaClient, table, h), table).toEqual([]);
    }
    expect(await ledger(mayaClient, h)).toEqual([]);
    expect((await mayaClient.rpc("former_households")).data).toEqual([]);
    expectRpcError(await mayaClient.rpc("former_household", { p_household: h }), "not_allowed");
    expectRpcError(await mayaClient.rpc("record_repayment", { p_actor: maya.member, p_recipient: rahul.member, p_amount: 100 }), "exceeds_balance");
    // Rahul still sees what's open with Priya, but no longer Maya's Share.
    expect((await rows(rahulClient, "expense_shares", h)).some((s) => s.member_id === maya.member)).toBe(false);

    // Safe rejoin: Priya invites Maya back; she is the same Member and sees the whole history again.
    const back = await join(h, priya, maya.account);
    expect(back.member).toBe(maya.member);
    const { count } = await adminClient()
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("household_id", h)
      .eq("account_id", maya.account.id);
    expect(count).toBe(1);
    expect((await rows(mayaClient, "expenses", h)).length).toBe(3);
    expect((await rows(mayaClient, "settlements", h)).length).toBe(2);
  }, 90_000);

  it("lets a departed Payer only lower open Shares or reverse, even in an archived Household", async () => {
    const { id: h, people } = await household("Archived settle flat", ["Rahul", "Maya", "Priya"]);
    const [rahul, maya, priya] = people;
    const shop = await expense(rahul, 30000, [rahul.member, maya.member, priya.member], "Weekly shop");
    const pizza = await expense(rahul, 6000, [rahul.member, maya.member, priya.member], "Pizza");
    // Priya settles up fully before anyone leaves.
    const paid = await priya.account.client.rpc("record_repayment", {
      p_actor: priya.member,
      p_recipient: rahul.member,
      p_amount: 12000,
    });
    expect(paid.error).toBeNull();
    expect(
      (await rahul.account.client.rpc("confirm_repayment", { p_actor: rahul.member, p_repayment: paid.data as string })).error,
    ).toBeNull();
    await leave(rahul);
    await leave(priya);
    await leave(maya);
    const { data: archived } = await adminClient().from("households").select("archived_at").eq("id", h).single();
    expect(archived!.archived_at).not.toBeNull();

    const rahulClient = rahul.account.client;
    // Priya's pair is closed: her Share can't be touched, and nothing that would reopen it is allowed.
    expectRpcError(
      await rahulClient.rpc("reduce_expense", {
        p_actor: rahul.member,
        p_expense: shop,
        p_version: 1,
        p_participants: [rahul.member, maya.member, priya.member],
        p_amounts: [10000, 10000, 5000],
        p_reason: "Priya was away",
      }),
      "not_a_reduction",
    );
    expectRpcError(
      await rahulClient.rpc("reverse_expense", { p_actor: rahul.member, p_expense: pizza, p_version: 1, p_reason: "Oops" }),
      "not_allowed",
    );
    // His own Share stays.
    expectRpcError(
      await rahulClient.rpc("reduce_expense", {
        p_actor: rahul.member,
        p_expense: shop,
        p_version: 1,
        p_participants: [rahul.member, maya.member, priya.member],
        p_amounts: [5000, 10000, 10000],
        p_reason: "Mine",
      }),
      "not_a_reduction",
    );
    // Lowering Maya's open Share works, archived or not, and she's told.
    const reduced = await rahulClient.rpc("reduce_expense", {
      p_actor: rahul.member,
      p_expense: shop,
      p_version: 1,
      p_participants: [rahul.member, maya.member, priya.member],
      p_amounts: [10000, 4000, 10000],
      p_reason: "Maya was away half the week",
    });
    expect(reduced.error).toBeNull();
    expect(reduced.data).toEqual({ status: "reduced", version: 2 });
    const mayaLedger = await ledger(maya.account.client, h);
    expect(mayaLedger.map((l) => l.amount_minor).sort((a, b) => a - b)).toEqual([2000, 4000]);
    const { data: told } = await maya.account.client.from("notifications").select("kind").eq("household_id", h);
    expect(told!.map((n) => n.kind)).toContain("expense_edited");
    // A current-only action stays refused for him.
    expectRpcError(
      await rahulClient.rpc("open_dispute", { p_actor: rahul.member, p_expense: shop, p_reason: "x" }),
      "not_allowed",
    );
  }, 90_000);
});
