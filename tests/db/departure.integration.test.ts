/**
 * Seam 2: leaving, removal's effect, archive, restore and rejoin (spec 4,
 * S4-T4), through supabase-js as signed-in test Accounts. Departure is one
 * Household transaction: access ends, the leaver's pending requests of both
 * kinds are cancelled, their unfinished Chores go back to Unassigned, history
 * stays, their Invites stop working. Archive and restore need every current
 * Member; the last departure archives the Household and leaves that Member a
 * narrow right to restore it.
 * Decisions: docs/specs/01-database-design.md ("Spec 4 decisions: leave, archive and restore").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

const today = serverToday();
const createdHouseholds: string[] = [];

interface Housemate {
  account: TestAccount;
  member: string;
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

async function invite(inviter: Housemate, email: string): Promise<string> {
  const { data, error } = await inviter.account.client.rpc("create_invite", { p_actor: inviter.member, p_email: email });
  expect(error).toBeNull();
  return (data as { token: string }).token;
}

async function join(household: string, inviter: Housemate, account: TestAccount): Promise<Housemate> {
  const joined = await account.client.rpc("accept_invite", { p_token: await invite(inviter, account.email) });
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

async function addChore(who: Housemate, name: string, assignee: string | null, effort = 2): Promise<string> {
  const { data, error } = await who.account.client.rpc("add_chore", {
    p_actor: who.member,
    p_today: today,
    p_name: name,
    p_due_date: today,
    p_effort: effort,
    p_assignee: assignee,
  });
  expect(error).toBeNull();
  return data as string;
}

async function leave(who: Housemate, client: SupabaseClient = who.account.client) {
  return client.rpc("leave_household", { p_actor: who.member });
}

async function chore(id: string) {
  const { data } = await adminClient().from("chores").select("assignee_id, done").eq("id", id).single();
  return data!;
}

async function request(id: string) {
  const { data } = await adminClient().from("swap_requests").select("status, cancel_reason").eq("id", id).single();
  return data!;
}

async function householdRow(id: string) {
  const { data } = await adminClient().from("households").select("archived_at, restorer_id").eq("id", id).single();
  return data!;
}

async function kinds(household: string) {
  const { data } = await adminClient().from("activity").select("kind").eq("household_id", household).order("id");
  return (data ?? []).map((r) => r.kind as string);
}

async function proposeArchive(who: Housemate) {
  return who.account.client.rpc("propose_archive", { p_actor: who.member });
}

async function proposeRestore(who: Housemate) {
  return who.account.client.rpc("propose_restore", { p_actor: who.member });
}

async function vote(who: Housemate, proposal: string, yes: boolean) {
  return who.account.client.rpc("cast_vote", { p_actor: who.member, p_proposal: proposal, p_yes: yes });
}

afterAll(async () => {
  if (createdHouseholds.length) {
    const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
    expect(error).toBeNull();
  }
  await deleteTestAccounts();
});

describe("leaving a Household", () => {
  it("ends access, returns unfinished work to Unassigned, keeps completed work, cancels requests and Invites", async () => {
    const flat = await household("Leaving flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, maya, sam] = flat.people;

    const dishes = await addChore(rahul, "Dishes", rahul.member);
    const bins = await addChore(rahul, "Bins", rahul.member);
    const laundry = await addChore(maya, "Laundry", maya.member);
    const mop = await addChore(sam, "Mop", sam.member);
    expect((await rahul.account.client.rpc("set_done", { p_actor: rahul.member, p_chore: bins, p_done: true })).error).toBeNull();

    // Rahul offers Dishes for Maya's Laundry; Sam asks Rahul to cover Mop.
    const swap = await rahul.account.client.rpc("request_swap", {
      p_actor: rahul.member,
      p_offered_chore: dishes,
      p_requested_chore: laundry,
      p_note: null,
    });
    expect(swap.error).toBeNull();
    const cover = await sam.account.client.rpc("request_cover", {
      p_actor: sam.member,
      p_chore: mop,
      p_recipient: rahul.member,
      p_note: null,
    });
    expect(cover.error).toBeNull();
    const token = await invite(rahul, "friend-of-rahul@example.test");

    const left = await leave(rahul);
    expect(left.error).toBeNull();
    expect(left.data).toMatchObject({ archived: false, unassigned: 1 });

    expect(await chore(dishes)).toEqual({ assignee_id: null, done: false });
    expect(await chore(bins)).toEqual({ assignee_id: rahul.member, done: true });
    expect(await request(swap.data as string)).toEqual({ status: "cancelled", cancel_reason: "member_left" });
    expect(await request(cover.data as string)).toEqual({ status: "cancelled", cancel_reason: "member_left" });
    const { data: preview } = await adminClient().rpc("invite_preview", { p_token: token });
    expect((preview as { status: string }).status).toBe("cancelled");

    const after = await kinds(flat.id);
    expect(after).toContain("member_left");
    expect(after).toContain("swap_cancelled");
    expect(after).toContain("cover_cancelled");

    // Reads and writes are gone for Rahul, even in a second tab.
    const tab = await rahul.account.newClient();
    const { data: seen } = await tab.from("chores").select("id").eq("household_id", flat.id);
    expect(seen).toEqual([]);
    expectRpcError(
      await tab.rpc("add_chore", {
        p_actor: rahul.member,
        p_today: today,
        p_name: "Sneaky",
        p_due_date: today,
        p_effort: 1,
        p_assignee: null,
      }),
      "not_allowed",
    );
    expectRpcError(await leave(rahul, tab), "not_allowed");

    // Maya is told, and Rahul's history stays readable to the others.
    const { data: notes } = await maya.account.client
      .from("notifications")
      .select("kind")
      .eq("household_id", flat.id)
      .eq("kind", "member_left");
    expect(notes).toHaveLength(1);
    // Rahul keeps a notice of his own (it also closes the Household in his other tabs).
    const { data: own } = await tab
      .from("notifications")
      .select("summary")
      .eq("household_id", flat.id)
      .eq("kind", "member_left");
    expect(own).toEqual([{ summary: "You left Leaving flat" }]);
    const { data: rahulRow } = await maya.account.client.from("members").select("display_name").eq("id", rahul.member).single();
    expect(rahulRow!.display_name).toBe("Rahul");
  });

  it("refuses requests to a Former Member and never lets acceptance and departure both win", async () => {
    const flat = await household("Race flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, maya, sam] = flat.people;
    const dishes = await addChore(rahul, "Dishes", rahul.member);
    const laundry = await addChore(maya, "Laundry", maya.member);
    const sent = await rahul.account.client.rpc("request_swap", {
      p_actor: rahul.member,
      p_offered_chore: dishes,
      p_requested_chore: laundry,
      p_note: null,
    });
    expect(sent.error).toBeNull();

    const [accepted, left] = await Promise.all([
      maya.account.client.rpc("accept_swap", { p_actor: maya.member, p_request: sent.data }),
      leave(rahul),
    ]);
    expect(left.error).toBeNull();
    expect(accepted.error).toBeNull();
    const outcome = (accepted.data as { status: string }).status;
    expect(["accepted", "cancelled"]).toContain(outcome);
    // Whatever happened first, nothing stays with Rahul unfinished.
    const { data: his } = await adminClient()
      .from("chores")
      .select("id")
      .eq("assignee_id", rahul.member)
      .eq("done", false);
    expect(his).toEqual([]);
    if (outcome === "cancelled") expect(await chore(laundry)).toEqual({ assignee_id: maya.member, done: false });
    else expect(await chore(laundry)).toEqual({ assignee_id: null, done: false });

    const mop = await addChore(sam, "Mop", sam.member);
    expectRpcError(
      await sam.account.client.rpc("request_cover", { p_actor: sam.member, p_chore: mop, p_recipient: rahul.member, p_note: null }),
      "invalid_recipient",
    );
    const dust = await addChore(sam, "Dust", null);
    expectRpcError(
      await sam.account.client.rpc("assign_chore", { p_actor: sam.member, p_chore: dust, p_assignee: rahul.member }),
      "invalid_assignee",
    );
  });

  it("is not available in a Demo household", async () => {
    const rahul = await person("Rahul");
    const { data: demo, error } = await rahul.client.rpc("create_my_demo", { p_today: today });
    expect(error).toBeNull();
    const { data: you } = await rahul.client
      .from("members")
      .select("id")
      .eq("household_id", demo as string)
      .eq("demo_slot", "you")
      .single();
    expectRpcError(await rahul.client.rpc("leave_household", { p_actor: you!.id }), "not_allowed");
  });
});

describe("rejoining", () => {
  it("reactivates the same Member with no duplicate identity; old work stays where departure left it", async () => {
    const flat = await household("Rejoin flat", ["Rahul", "Maya"]);
    const [rahul, maya] = flat.people;
    const dishes = await addChore(rahul, "Dishes", rahul.member);
    expect((await leave(rahul)).error).toBeNull();

    const back = await join(flat.id, maya, rahul.account);
    expect(back.member).toBe(rahul.member);
    const { count } = await adminClient()
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("household_id", flat.id)
      .eq("account_id", rahul.account.id);
    expect(count).toBe(1);
    expect(await chore(dishes)).toEqual({ assignee_id: null, done: false });
    expect((await kinds(flat.id)).slice(-1)).toEqual(["member_rejoined"]);
  });
});

describe("archive and restore", () => {
  it("needs every current Member, then pauses work, Invites and votes and closes pending requests", async () => {
    const flat = await household("Archive flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, maya, sam] = flat.people;
    const dishes = await addChore(rahul, "Dishes", rahul.member);
    const mop = await addChore(sam, "Mop", sam.member);
    const cover = await rahul.account.client.rpc("request_cover", {
      p_actor: rahul.member,
      p_chore: dishes,
      p_recipient: maya.member,
      p_note: null,
    });
    expect(cover.error).toBeNull();
    const token = await invite(maya, "friend-of-maya@example.test");

    const proposed = await proposeArchive(rahul);
    expect(proposed.error).toBeNull();
    const id = (proposed.data as { id: string; status: string }).id;
    expect((proposed.data as { status: string }).status).toBe("open");
    expectRpcError(await proposeArchive(maya), "vote_already_open");
    expect(((await vote(maya, id, true)).data as { status: string }).status).toBe("open");
    expect((await householdRow(flat.id)).archived_at).toBeNull();
    expect(((await vote(sam, id, true)).data as { status: string }).status).toBe("passed");

    expect((await householdRow(flat.id)).archived_at).not.toBeNull();
    expect(await request(cover.data as string)).toEqual({ status: "cancelled", cancel_reason: "household_archived" });
    const { data: preview } = await adminClient().rpc("invite_preview", { p_token: token });
    expect((preview as { status: string }).status).toBe("cancelled");
    expect(await kinds(flat.id)).toContain("household_archived");

    // History stays readable; new work, edits, Invites, renames and other votes are paused.
    const { data: chores } = await maya.account.client.from("chores").select("id").eq("household_id", flat.id);
    expect(chores).toHaveLength(2);
    expectRpcError(
      await maya.account.client.rpc("add_chore", {
        p_actor: maya.member,
        p_today: today,
        p_name: "New",
        p_due_date: today,
        p_effort: 1,
        p_assignee: null,
      }),
      "household_archived",
    );
    expectRpcError(
      await sam.account.client.rpc("set_done", { p_actor: sam.member, p_chore: mop, p_done: true }),
      "household_archived",
    );
    expectRpcError(
      await maya.account.client.rpc("create_invite", { p_actor: maya.member, p_email: "later@example.test" }),
      "household_archived",
    );
    expectRpcError(
      await maya.account.client.rpc("rename_household", { p_actor: maya.member, p_name: "Renamed" }),
      "household_archived",
    );
    expectRpcError(
      await maya.account.client.rpc("propose_time_zone", { p_actor: maya.member, p_time_zone: "Asia/Kolkata" }),
      "household_archived",
    );
    expectRpcError(await proposeArchive(maya), "already_archived");

    // Restoring needs everyone too; one no rejects it.
    const restore = await proposeRestore(maya);
    expect(restore.error).toBeNull();
    const restoreId = (restore.data as { id: string }).id;
    expect(((await vote(rahul, restoreId, false)).data as { status: string }).status).toBe("rejected");
    expect((await householdRow(flat.id)).archived_at).not.toBeNull();

    const again = await proposeRestore(maya);
    const againId = (again.data as { id: string }).id;
    await vote(rahul, againId, true);
    expect(((await vote(sam, againId, true)).data as { status: string }).status).toBe("passed");
    expect((await householdRow(flat.id)).archived_at).toBeNull();
    expect(await kinds(flat.id)).toContain("household_restored");
    expect((await sam.account.client.rpc("set_done", { p_actor: sam.member, p_chore: mop, p_done: true })).error).toBeNull();
  });

  it("lets a sole Member archive and restore alone, and refuses restoring an active Household", async () => {
    const flat = await household("Solo flat", ["Rahul"]);
    const [rahul] = flat.people;
    expectRpcError(await proposeRestore(rahul), "not_archived");
    expect(((await proposeArchive(rahul)).data as { status: string }).status).toBe("passed");
    expect((await householdRow(flat.id)).archived_at).not.toBeNull();
    expect(((await proposeRestore(rahul)).data as { status: string }).status).toBe("passed");
    expect((await householdRow(flat.id)).archived_at).toBeNull();
  });

  it("archives on the last departure and lets only that Member restore it, as the same identity", async () => {
    const flat = await household("Last flat", ["Rahul", "Maya"]);
    const [rahul, maya] = flat.people;
    const dishes = await addChore(maya, "Dishes", maya.member);
    expect((await leave(rahul)).error).toBeNull();
    expectRpcError(await rahul.account.client.rpc("restore_household", { p_household: flat.id }), "not_allowed");

    const last = await leave(maya);
    expect(last.error).toBeNull();
    expect(last.data).toMatchObject({ archived: true });
    expect(await householdRow(flat.id)).toMatchObject({ restorer_id: maya.member });
    expect(await chore(dishes)).toEqual({ assignee_id: null, done: false });

    // Maya sees it among Households she can restore; Rahul doesn't.
    const { data: mine } = await maya.account.client.rpc("restorable_households");
    expect((mine as { id: string; name: string }[]).map((h) => h.id)).toContain(flat.id);
    const { data: his } = await rahul.account.client.rpc("restorable_households");
    expect((his as { id: string }[]).map((h) => h.id)).not.toContain(flat.id);
    expectRpcError(await rahul.account.client.rpc("restore_household", { p_household: flat.id }), "not_allowed");

    const restored = await maya.account.client.rpc("restore_household", { p_household: flat.id });
    expect(restored.error).toBeNull();
    expect(await householdRow(flat.id)).toEqual({ archived_at: null, restorer_id: null });
    expect(await memberId(maya.account, flat.id)).toBe(maya.member);
    const { data: back } = await maya.account.client.from("members").select("id, left_at").eq("id", maya.member).single();
    expect(back).toEqual({ id: maya.member, left_at: null });
    expect((await kinds(flat.id)).slice(-1)).toEqual(["household_restored"]);
    // The right is used up.
    expectRpcError(await maya.account.client.rpc("restore_household", { p_household: flat.id }), "not_allowed");
  });

  it("removal by vote runs the same departure", async () => {
    const flat = await household("Removal flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, maya, sam] = flat.people;
    const mop = await addChore(sam, "Mop", sam.member);
    const proposed = await rahul.account.client.rpc("propose_removal", {
      p_actor: rahul.member,
      p_subject: sam.member,
      p_reason: "Moved out months ago",
    });
    expect(proposed.error).toBeNull();
    const id = (proposed.data as { id: string }).id;
    expect(((await vote(maya, id, true)).data as { status: string }).status).toBe("passed");
    expect(await chore(mop)).toEqual({ assignee_id: null, done: false });
    const { data } = await adminClient().from("members").select("left_reason").eq("id", sam.member).single();
    expect(data!.left_reason).toBe("removed");
  });
});
