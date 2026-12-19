/**
 * Seam 2: fixes from the Spec 4 review (spec #28), through supabase-js as
 * signed-in test Accounts: consent proposals, Dispute visibility, Realtime
 * DELETE events, the expense currency, Former Member settlement paths, Chore
 * restoration after departure, the first time zone, restoration rights and
 * corrections that keep a Former Member's Share.
 * Decisions: docs/specs/01-database-design.md ("Spec 4 decisions: review fixes").
 */
import type { RealtimePostgresChangesPayload, SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { loadMoney } from "@/lib/money/load";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

type Change = RealtimePostgresChangesPayload<Record<string, unknown>>;

const createdHouseholds: string[] = [];
const today = serverToday();
const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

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

function recordExpense(
  who: Housemate,
  total: number,
  participants: string[],
  description: string,
  options: { amounts?: number[]; spentOn?: string; currency?: string } = {},
) {
  return who.account.client.rpc("record_expense", {
    p_actor: who.member,
    p_total: total,
    p_category: "groceries",
    p_description: description,
    p_spent_on: options.spentOn ?? today,
    p_today: today,
    p_split: options.amounts ? "exact" : "equal",
    p_participants: participants,
    p_amounts: options.amounts ?? null,
    p_currency: options.currency ?? "INR",
  });
}

async function expense(who: Housemate, total: number, participants: string[], description: string, amounts?: number[]) {
  const { data, error } = await recordExpense(who, total, participants, description, { amounts });
  expect(error).toBeNull();
  return (data as { expense_id: string }).expense_id;
}

async function leave(who: Housemate) {
  const { error } = await who.account.client.rpc("leave_household", { p_actor: who.member });
  expect(error).toBeNull();
}

async function waitFor(check: () => boolean, ms = 15_000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out waiting for Realtime changes");
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** Subscribes to postgres_changes, resolving once Realtime is listening to the database. */
async function listen(
  client: SupabaseClient,
  name: string,
  spec: { event: "*" | "DELETE"; table?: string; filter?: string },
  changes: Change[],
) {
  await client.realtime.setAuth();
  await new Promise<void>((resolve, reject) => {
    client
      .channel(name)
      .on("postgres_changes", { schema: "public", ...spec } as never, (c: Change) => changes.push(c))
      .on("system", {}, (m: { extension?: string; status?: string }) => {
        if (m.extension === "postgres_changes" && m.status === "ok") resolve();
      })
      .subscribe((status, err) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(err ?? new Error(status));
      });
  });
}

afterAll(async () => {
  for (const account of pool.values()) await account.client.removeAllChannels();
  if (createdHouseholds.length) {
    const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
    expect(error).toBeNull();
  }
  await deleteTestAccounts();
});

describe("expense consent", () => {
  it("goes stale when a participant leaves before everyone agreed, even if they rejoin", async () => {
    const { id: h, people } = await household("Consent flat", ["Rahul", "Sam"]);
    const [rahul, sam] = people;
    // Maya joins today: a backdated expense needs her consent.
    const maya = await join(h, rahul, await person("Maya"));
    const proposed = await recordExpense(rahul, 9000, [rahul.member, sam.member, maya.member], "Old groceries", {
      spentOn: yesterday,
    });
    expect(proposed.error).toBeNull();
    const { proposal_id: proposal } = proposed.data as { proposal_id: string };

    // Sam leaves and comes back: he never agreed to a debt from before his return.
    await leave(sam);
    await join(h, rahul, sam.account);

    const answer = await maya.account.client.rpc("respond_expense_proposal", {
      p_actor: maya.member,
      p_proposal: proposal,
      p_accept: true,
    });
    expect(answer.error).toBeNull();
    expect((answer.data as { status: string }).status).toBe("stale");
    const { data: expenses } = await rahul.account.client.from("expenses").select("id").eq("household_id", h);
    expect(expenses).toEqual([]);
  }, 90_000);
});

describe("expense currency", () => {
  it("refuses an expense entered in a currency the Household no longer uses", async () => {
    const { id: h, people } = await household("Currency flat", ["Rahul", "Maya"]);
    const [rahul, maya] = people;
    // Maya switches the empty Household to JPY while Rahul's form still says INR.
    expect((await maya.account.client.rpc("set_household_currency", { p_actor: maya.member, p_currency: "JPY" })).error)
      .toBeNull();
    expectRpcError(
      await recordExpense(rahul, 10000, [rahul.member, maya.member], "Dinner", { currency: "INR" }),
      "currency_changed",
    );
    const { data: expenses } = await rahul.account.client.from("expenses").select("id").eq("household_id", h);
    expect(expenses).toEqual([]);
    expect((await recordExpense(rahul, 1000, [rahul.member, maya.member], "Dinner", { currency: "JPY" })).error).toBeNull();
  }, 60_000);
});

describe("Dispute status", () => {
  it("is never readable for an expense the caller can't see", async () => {
    const { people } = await household("Dispute status flat", ["Rahul", "Maya"]);
    const [rahul, maya] = people;
    const shop = await expense(rahul, 4000, [rahul.member, maya.member], "Shop");
    expect((await maya.account.client.rpc("open_dispute", { p_actor: maya.member, p_expense: shop, p_reason: "Wrong" })).error)
      .toBeNull();
    expect((await maya.account.client.rpc("expense_disputed", { p_expense: shop })).data).toBe(true);

    const outsider = await person("Outsider");
    expect((await outsider.client.rpc("expense_disputed", { p_expense: shop })).data).toBe(false);
  }, 60_000);
});

describe("Realtime DELETE events", () => {
  it("never tell an unrelated Account who left a Rotation", async () => {
    const { people } = await household("Rotation flat", ["Rahul", "Maya"]);
    const [rahul, maya] = people;
    const made = await rahul.account.client.rpc("create_schedule", {
      p_actor: rahul.member,
      p_today: today,
      p_name: "Bins",
      p_starts_on: today,
      p_effort: 2,
      p_room: "Outdoors",
      p_notes: null,
      p_members: null,
    });
    expect(made.error).toBeNull();

    const outsider = await person("Outsider");
    const changes: Change[] = [];
    await listen(outsider.client, "test-outsider-deletes", { event: "DELETE" }, changes);
    await leave(maya);
    await new Promise((r) => setTimeout(r, 5000));
    expect(JSON.stringify(changes)).not.toContain(maya.member);
  }, 60_000);
});

describe("a departed Payer", () => {
  it("lowers a Share using only the Shares they can read", async () => {
    const { id: h, people } = await household("Sparse flat", ["Rahul", "Maya", "Priya"]);
    const [rahul, maya, priya] = people;
    const shop = await expense(rahul, 30000, [rahul.member, maya.member, priya.member], "Weekly shop");
    // Priya settles up, so her Share is hidden from Rahul once he leaves.
    const paid = await priya.account.client.rpc("record_repayment", {
      p_actor: priya.member,
      p_recipient: rahul.member,
      p_amount: 10000,
    });
    expect(paid.error).toBeNull();
    expect(
      (await rahul.account.client.rpc("confirm_repayment", { p_actor: rahul.member, p_repayment: paid.data as string })).error,
    ).toBeNull();
    await leave(rahul);

    const { data: visible } = await rahul.account.client.from("expense_shares").select("member_id, amount_minor").eq("expense_id", shop);
    expect(visible).toEqual([{ member_id: maya.member, amount_minor: 10000 }]);
    const reduced = await rahul.account.client.rpc("reduce_expense", {
      p_actor: rahul.member,
      p_expense: shop,
      p_version: 1,
      p_participants: [maya.member],
      p_amounts: [4000],
      p_reason: "Maya was away",
    });
    expect(reduced.error).toBeNull();
    const { data: shares } = await adminClient().from("expense_shares").select("member_id, amount_minor").eq("expense_id", shop);
    expect(new Map(shares!.map((s) => [s.member_id, s.amount_minor]))).toEqual(
      new Map([
        [rahul.member, 10000],
        [maya.member, 4000],
        [priya.member, 10000],
      ]),
    );
    void h;
  }, 90_000);

  it("can't reverse an expense nobody else still owes on", async () => {
    const { people } = await household("Self flat", ["Rahul", "Maya"]);
    const [rahul] = people;
    const solo = await expense(rahul, 5000, [rahul.member], "Own lunch");
    await leave(rahul);
    expectRpcError(
      await rahul.account.client.rpc("reverse_expense", { p_actor: rahul.member, p_expense: solo, p_version: 1, p_reason: "x" }),
      "not_allowed",
    );
  }, 60_000);
});

describe("a Former Member's open Dispute", () => {
  it("stays readable and closable after the Payer removes them from the expense", async () => {
    const { people } = await household("Removed dispute flat", ["Rahul", "Maya", "Priya"]);
    const [rahul, maya, priya] = people;
    const shop = await expense(rahul, 30000, [rahul.member, maya.member, priya.member], "Weekly shop");
    const opened = await maya.account.client.rpc("open_dispute", { p_actor: maya.member, p_expense: shop, p_reason: "Away" });
    expect(opened.error).toBeNull();
    await leave(maya);
    const edited = await rahul.account.client.rpc("edit_expense", {
      p_actor: rahul.member,
      p_expense: shop,
      p_version: 1,
      p_total: 20000,
      p_category: "groceries",
      p_description: "Weekly shop",
      p_spent_on: today,
      p_split: "equal",
      p_participants: [rahul.member, priya.member],
      p_amounts: null,
      p_today: today,
      p_reason: "Maya was away",
    });
    expect(edited.error).toBeNull();

    const mayaClient = maya.account.client;
    const { data: seen } = await mayaClient.from("expenses").select("id").eq("id", shop);
    expect(seen).toEqual([{ id: shop }]);
    const { data: disputes } = await mayaClient.from("disputes").select("id, status").eq("expense_id", shop);
    expect(disputes).toEqual([{ id: opened.data, status: "open" }]);
    expect((await mayaClient.rpc("withdraw_dispute", { p_actor: maya.member, p_dispute: opened.data as string })).error)
      .toBeNull();
  }, 90_000);
});

describe("a Former Member's live view", () => {
  it("is signalled when a current Payer reverses what they owed", async () => {
    const { id: h, people } = await household("Signal flat", ["Rahul", "Maya"]);
    const [rahul, maya] = people;
    const shop = await expense(rahul, 4000, [rahul.member, maya.member], "Shop");
    await join(h, rahul, await person("Priya"));
    await leave(maya);

    const changes: Change[] = [];
    await listen(maya.account.client, "test-money-signals", {
      event: "*",
      table: "money_signals",
      filter: `account_id=eq.${maya.account.id}`,
    }, changes);
    const outsiderChanges: Change[] = [];
    const outsider = await person("Outsider");
    await listen(outsider.client, "test-outsider-signals", { event: "*", table: "money_signals" }, outsiderChanges);

    expect(
      (await rahul.account.client.rpc("reverse_expense", { p_actor: rahul.member, p_expense: shop, p_version: 1, p_reason: "Wrong" }))
        .error,
    ).toBeNull();
    await waitFor(() => changes.length > 0);
    expect(changes[0].new).toMatchObject({ household_id: h, account_id: maya.account.id });
    await new Promise((r) => setTimeout(r, 2000));
    expect(outsiderChanges).toEqual([]);
  }, 90_000);
});

describe("restoring a Chore", () => {
  it("leaves it Unassigned when its Assignee left while it was deleted", async () => {
    const { id: h, people } = await household("Restore chore flat", ["Rahul", "Maya"]);
    const [rahul, maya] = people;
    const added = await rahul.account.client.rpc("add_chore", {
      p_actor: rahul.member,
      p_name: "Mop",
      p_due_date: today,
      p_effort: 1,
      p_room: null,
      p_notes: null,
      p_assignee: maya.member,
      p_today: today,
    });
    expect(added.error).toBeNull();
    const chore = added.data as string;
    expect((await rahul.account.client.rpc("delete_chore", { p_actor: rahul.member, p_chore: chore })).error).toBeNull();
    await leave(maya);
    expect((await rahul.account.client.rpc("restore_chore", { p_actor: rahul.member, p_chore: chore })).error).toBeNull();
    const { data } = await rahul.account.client.from("chores").select("assignee_id, deleted_at").eq("id", chore).single();
    expect(data).toEqual({ assignee_id: null, deleted_at: null });
    void h;
  }, 60_000);
});

describe("the first time zone", () => {
  it("is chosen directly, never by a vote", async () => {
    const { people } = await household("Unset zone flat", ["Rahul", "Maya"]);
    const [rahul] = people;
    expectRpcError(
      await rahul.account.client.rpc("propose_time_zone", { p_actor: rahul.member, p_time_zone: "Asia/Kolkata" }),
      "time_zone_not_set",
    );
  }, 60_000);
});

describe("the last Member's restoration right", () => {
  it("doesn't depend on how many Households they could restore", async () => {
    const rahul = await person("Rahul");
    const admin = adminClient();
    const archivedAt = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    // The oldest first, then 50 newer ones.
    const ids: string[] = [];
    for (let i = 0; i < 51; i++) {
      const { data, error } = await admin
        .from("households")
        .insert({ name: `Old flat ${i}`, archived_at: archivedAt(1000 - i) })
        .select("id")
        .single();
      expect(error).toBeNull();
      ids.push(data!.id);
      createdHouseholds.push(data!.id);
    }
    const { data: members, error } = await admin
      .from("members")
      .insert(ids.map((id) => ({ household_id: id, account_id: rahul.id, display_name: "Rahul", colour: "m1", left_at: archivedAt(2000), left_reason: "left" })))
      .select("id, household_id");
    expect(error).toBeNull();
    for (const m of members!) {
      expect((await admin.from("households").update({ restorer_id: m.id }).eq("id", m.household_id)).error).toBeNull();
    }
    const restored = await rahul.client.rpc("restore_household", { p_household: ids[0] });
    expect(restored.error).toBeNull();
  }, 120_000);
});

describe("a current Payer's correction", () => {
  it("may keep or lower a Former Member's Share, never raise it or add one", async () => {
    const { id: h, people } = await household("Correction flat", ["Rahul", "Maya", "Priya"]);
    const [rahul, maya, priya] = people;
    const shop = await expense(rahul, 30000, [rahul.member, maya.member, priya.member], "Weekly shop");
    const other = await expense(rahul, 2000, [rahul.member, priya.member], "Milk");
    await leave(maya);
    const edit = (expenseId: string, version: number, total: number, participants: string[], amounts: number[], description: string) =>
      rahul.account.client.rpc("edit_expense", {
        p_actor: rahul.member,
        p_expense: expenseId,
        p_version: version,
        p_total: total,
        p_category: "groceries",
        p_description: description,
        p_spent_on: today,
        p_split: "exact",
        p_participants: participants,
        p_amounts: amounts,
        p_today: today,
        p_reason: "Fixing the split",
      });
    // Keeping Maya's Share while correcting Priya's.
    const kept = await edit(shop, 1, 28000, [rahul.member, maya.member, priya.member], [10000, 10000, 8000], "Weekly shop");
    expect(kept.error).toBeNull();
    expect((kept.data as { status: string }).status).toBe("edited");
    // Lowering it is fine too.
    expect((await edit(shop, 2, 26000, [rahul.member, maya.member, priya.member], [10000, 8000, 8000], "Weekly shop")).error)
      .toBeNull();
    // Raising it, or adding her to another expense, is not.
    expectRpcError(
      await edit(shop, 3, 27000, [rahul.member, maya.member, priya.member], [10000, 9000, 8000], "Weekly shop"),
      "former_share_raised",
    );
    expectRpcError(
      await edit(other, 1, 3000, [rahul.member, maya.member, priya.member], [1000, 1000, 1000], "Milk"),
      "invalid_participant",
    );
    void h;
  }, 90_000);
});

describe("loading the money screen", () => {
  it("always includes the expense of an open Dispute, however old", async () => {
    const { id: h, people } = await household("Old dispute flat", ["Rahul", "Maya"]);
    const [rahul, maya] = people;
    const old = await expense(rahul, 4000, [rahul.member, maya.member], "Old shop");
    expect((await maya.account.client.rpc("open_dispute", { p_actor: maya.member, p_expense: old, p_reason: "Wrong" })).error)
      .toBeNull();
    await expense(rahul, 2000, [rahul.member, maya.member], "Newer shop");
    const data = await loadMoney(maya.account.client, h, { expenseLimit: 1 });
    expect(data.expenses.map((e) => e.description).sort()).toEqual(["Newer shop", "Old shop"]);
    expect(data.moreExpenses).toBe(true);
  }, 60_000);
});
