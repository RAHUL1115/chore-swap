/**
 * Seam 2: renaming a Household and collective votes (spec 4, S4-T3), through
 * supabase-js as signed-in test Accounts. One approval process: a snapshot of
 * eligible voters, one vote each, the proposer counted, seven-day expiry, no
 * implied consent, closed by any membership change, and rechecked when the
 * result is applied. Decisions: docs/specs/01-database-design.md ("Spec 4 decisions: votes").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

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

async function join(household: string, inviter: Housemate, account: TestAccount): Promise<Housemate> {
  const { data: made, error } = await inviter.account.client.rpc("create_invite", {
    p_actor: inviter.member,
    p_email: account.email,
  });
  expect(error).toBeNull();
  const joined = await account.client.rpc("accept_invite", { p_token: (made as { token: string }).token });
  expect(joined.error).toBeNull();
  return { account, member: await memberId(account, household) };
}

// One Account per person, reused across Households (an Account may be a Member
// of many), to stay within Auth's rate limits.
const pool = new Map<string, TestAccount>();
async function person(name: string): Promise<TestAccount> {
  if (!pool.has(name)) pool.set(name, await createTestAccount(name));
  return pool.get(name)!;
}

/** A real Household with Members named `names`; the first creates it. */
async function household(name: string, names: string[]): Promise<{ id: string; people: Housemate[] }> {
  const accounts: TestAccount[] = [];
  for (const n of names) accounts.push(await person(n));
  // A vote changes a zone already chosen (the first one is set directly).
  const { data: id, error } = await accounts[0].client.rpc("create_household", { p_name: name, p_time_zone: "UTC" });
  expect(error).toBeNull();
  createdHouseholds.push(id as string);
  const people: Housemate[] = [{ account: accounts[0], member: await memberId(accounts[0], id as string) }];
  for (const account of accounts.slice(1)) people.push(await join(id as string, people[0], account));
  return { id: id as string, people };
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

async function latestActivity(client: SupabaseClient, household: string, count = 1) {
  const { data } = await client
    .from("activity")
    .select("kind, summary, actor_member_id")
    .eq("household_id", household)
    .order("id", { ascending: false })
    .limit(count);
  return data ?? [];
}

async function notificationsFor(person: Housemate, household: string) {
  const { data, error } = await person.account.client
    .from("notifications")
    .select("kind, summary, data")
    .eq("household_id", household)
    .order("id");
  expect(error).toBeNull();
  return data ?? [];
}

async function proposal(client: SupabaseClient, id: string) {
  const { data, error } = await client
    .from("proposals")
    .select("kind, status, needed, voters, subject_id, reason, time_zone, proposed_by")
    .eq("id", id)
    .single();
  expect(error).toBeNull();
  return data!;
}

async function proposeTimeZone(person: Housemate, zone: string) {
  return person.account.client.rpc("propose_time_zone", { p_actor: person.member, p_time_zone: zone });
}

async function proposeRemoval(person: Housemate, subject: Housemate, reason: string) {
  return person.account.client.rpc("propose_removal", {
    p_actor: person.member,
    p_subject: subject.member,
    p_reason: reason,
  });
}

async function vote(person: Housemate, id: string, yes: boolean, client = person.account.client) {
  return client.rpc("cast_vote", { p_actor: person.member, p_proposal: id, p_yes: yes });
}

async function timeZone(household: string) {
  const { data } = await adminClient().from("households").select("time_zone").eq("id", household).single();
  return data!.time_zone as string | null;
}

async function isActive(member: string) {
  const { data } = await adminClient().from("members").select("left_at, left_reason").eq("id", member).single();
  return data!;
}

afterAll(async () => {
  if (createdHouseholds.length) {
    const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
    expect(error).toBeNull();
  }
  await deleteTestAccounts();
});

describe("renaming a Household", () => {
  it("lets any Member rename it, with an Activity log entry and a notice to the others", async () => {
    const flat = await household("Old flat", ["Rahul", "Maya"]);
    const [rahul, maya] = flat.people;

    expect((await maya.account.client.rpc("rename_household", { p_actor: maya.member, p_name: "  New flat " })).error).toBeNull();

    const { data } = await rahul.account.client.from("households").select("name").eq("id", flat.id).single();
    expect(data!.name).toBe("New flat");
    expect(await latestActivity(rahul.account.client, flat.id)).toEqual([
      { kind: "household_renamed", summary: "Maya renamed Old flat to New flat", actor_member_id: maya.member },
    ]);
    expect((await notificationsFor(rahul, flat.id)).at(-1)).toMatchObject({
      kind: "household_renamed",
      summary: "Maya renamed Old flat to New flat",
    });
  });

  it("refuses an empty or too long name, and writes nothing for the same name", async () => {
    const flat = await household("Same flat", ["Rahul"]);
    const [rahul] = flat.people;
    expectRpcError(await rahul.account.client.rpc("rename_household", { p_actor: rahul.member, p_name: "  " }), "invalid_name");
    expectRpcError(
      await rahul.account.client.rpc("rename_household", { p_actor: rahul.member, p_name: "x".repeat(61) }),
      "invalid_name",
    );
    expect((await rahul.account.client.rpc("rename_household", { p_actor: rahul.member, p_name: "Same flat" })).error).toBeNull();
    expect((await latestActivity(rahul.account.client, flat.id))[0].kind).toBe("household_created");
  });

  it("can't rename a Demo household", async () => {
    const owner = await person("Rahul");
    const { data: demo } = await owner.client.rpc("create_my_demo", { p_today: serverToday() });
    const { data: you } = await owner.client
      .from("members")
      .select("id")
      .eq("household_id", demo as string)
      .eq("demo_slot", "you")
      .single();
    expectRpcError(await owner.client.rpc("rename_household", { p_actor: you!.id, p_name: "Mine" }), "not_allowed");
  });
});

describe("time zone vote", () => {
  it("applies at once for a sole Member: the proposer's own vote is more than half", async () => {
    const flat = await household("Solo flat", ["Rahul"]);
    const [rahul] = flat.people;
    const { data, error } = await proposeTimeZone(rahul, "Asia/Kolkata");
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: "passed" });
    expect(await timeZone(flat.id)).toBe("Asia/Kolkata");
    expect((await latestActivity(rahul.account.client, flat.id, 2)).map((a) => a.kind)).toEqual([
      "time_zone_changed",
      "vote_passed",
    ]);
  });

  it("needs more than half of three Members, counts the proposer and notifies the others", async () => {
    const flat = await household("TZ flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, maya, sam] = flat.people;
    const { data, error } = await proposeTimeZone(rahul, "Europe/London");
    expect(error).toBeNull();
    const { id, status } = data as { id: string; status: string };
    expect(status).toBe("open");
    expect(await proposal(maya.account.client, id)).toMatchObject({
      kind: "time_zone",
      status: "open",
      needed: 2,
      voters: 3,
      time_zone: "Europe/London",
      proposed_by: rahul.member,
    });
    expect((await notificationsFor(sam, flat.id)).at(-1)).toMatchObject({
      kind: "vote_proposed",
      summary: "Rahul proposed changing the time zone to Europe/London",
      data: { proposal_id: id },
    });
    expect(await timeZone(flat.id)).toBe("UTC");

    const yes = await vote(maya, id, true);
    expect(yes.error).toBeNull();
    expect(yes.data).toMatchObject({ status: "passed" });
    expect(await timeZone(flat.id)).toBe("Europe/London");
    expect((await notificationsFor(sam, flat.id)).slice(-2).map((n) => n.kind)).toEqual(["vote_passed", "time_zone_changed"]);

    // Closed: Sam's late vote records nothing.
    expect((await vote(sam, id, true)).data).toEqual({ status: "passed", closed: true });
  });

  it("refuses an unknown or unchanged zone and a second open time zone vote", async () => {
    const flat = await household("TZ refusals", ["Rahul", "Maya"]);
    const [rahul, maya] = flat.people;
    expectRpcError(await proposeTimeZone(rahul, "Mars/Olympus"), "invalid_time_zone");
    expectRpcError(await proposeTimeZone(rahul, "UTC"), "same_time_zone");
    expect((await proposeTimeZone(rahul, "Asia/Tokyo")).error).toBeNull();
    expectRpcError(await proposeTimeZone(maya, "Asia/Kolkata"), "vote_already_open");

    await adminClient().from("households").update({ time_zone: "Asia/Tokyo" }).eq("id", flat.id);
    const other = await household("TZ same", ["Rahul"]);
    await adminClient().from("households").update({ time_zone: "Asia/Tokyo" }).eq("id", other.id);
    expectRpcError(await proposeTimeZone(other.people[0], "Asia/Tokyo"), "same_time_zone");
  });

  it("never treats silence as consent, and fails once a yes is out of reach", async () => {
    const flat = await household("TZ no", ["Rahul", "Maya"]);
    const [rahul, maya] = flat.people;
    const { data } = await proposeTimeZone(rahul, "Asia/Tokyo");
    const { id } = data as { id: string };
    expect((await proposal(rahul.account.client, id)).status).toBe("open");

    const no = await vote(maya, id, false);
    expect(no.data).toMatchObject({ status: "rejected" });
    expect(await timeZone(flat.id)).toBe("UTC");
    expect((await latestActivity(rahul.account.client, flat.id))[0]).toMatchObject({
      kind: "vote_rejected",
      actor_member_id: maya.member,
    });
  });

  it("lets the proposer withdraw an open vote", async () => {
    const flat = await household("TZ withdraw", ["Rahul", "Maya"]);
    const [rahul, maya] = flat.people;
    const { data } = await proposeTimeZone(rahul, "Asia/Tokyo");
    const { id } = data as { id: string };
    expectRpcError(await maya.account.client.rpc("withdraw_proposal", { p_actor: maya.member, p_proposal: id }), "not_proposer");
    expect((await rahul.account.client.rpc("withdraw_proposal", { p_actor: rahul.member, p_proposal: id })).error).toBeNull();
    expect((await proposal(rahul.account.client, id)).status).toBe("withdrawn");
    expect((await latestActivity(rahul.account.client, flat.id))[0].kind).toBe("vote_withdrawn");
  });
});

describe("removal vote", () => {
  it("never lets one of two Members remove the other", async () => {
    const flat = await household("Two flat", ["Rahul", "Maya"]);
    const [rahul, maya] = flat.people;
    expectRpcError(await proposeRemoval(rahul, maya, "Moved out months ago"), "removal_needs_three");
  });

  it("requires a reason and another current Member as the subject", async () => {
    const flat = await household("Reason flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, , sam] = flat.people;
    expectRpcError(await proposeRemoval(rahul, sam, "   "), "invalid_reason");
    expectRpcError(await proposeRemoval(rahul, sam, "x".repeat(201)), "invalid_reason");
    expectRpcError(await proposeRemoval(rahul, rahul, "Myself"), "invalid_subject");
  });

  it("with three Members needs both others; the subject can't vote and is told of the proposal and outcome", async () => {
    const flat = await household("Three flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, maya, sam] = flat.people;
    const { data, error } = await proposeRemoval(rahul, sam, "Hasn't lived here since June");
    expect(error).toBeNull();
    const { id } = data as { id: string };
    expect(await proposal(maya.account.client, id)).toMatchObject({
      kind: "removal",
      status: "open",
      needed: 2,
      voters: 2,
      subject_id: sam.member,
      reason: "Hasn't lived here since June",
    });
    expect((await notificationsFor(sam, flat.id)).at(-1)).toMatchObject({
      kind: "vote_proposed",
      summary: "Rahul proposed removing Sam: Hasn't lived here since June",
    });

    expectRpcError(await vote(sam, id, false), "not_eligible");
    expect(await isActive(sam.member)).toEqual({ left_at: null, left_reason: null });

    expect((await vote(maya, id, true)).data).toMatchObject({ status: "passed" });
    expect(await isActive(sam.member)).toMatchObject({ left_reason: "removed" });
    expect((await latestActivity(rahul.account.client, flat.id, 2)).map((a) => a.kind)).toEqual([
      "member_removed",
      "vote_passed",
    ]);
    // A Former Member still reads their own notices.
    expect((await notificationsFor(sam, flat.id)).at(-1)).toMatchObject({ kind: "member_removed" });
    const { data: seen } = await sam.account.client.from("households").select("id").eq("id", flat.id);
    expect(seen).toEqual([]);
  });

  it("with four Members, two of the three eligible voters suffice", async () => {
    const flat = await household("Four flat", ["Rahul", "Maya", "Sam", "Dev"]);
    const [rahul, maya, sam, dev] = flat.people;
    const { data } = await proposeRemoval(rahul, dev, "Never paid in");
    const { id } = data as { id: string };
    expect(await proposal(rahul.account.client, id)).toMatchObject({ needed: 2, voters: 3 });
    expect((await vote(maya, id, true)).data).toMatchObject({ status: "passed" });
    expect(await isActive(dev.member)).toMatchObject({ left_reason: "removed" });
    expect(await isActive(sam.member)).toEqual({ left_at: null, left_reason: null });
  });
});

describe("the approval process", () => {
  it("expires after seven days: a late vote finds it closed and records nothing and the log records the expiry", async () => {
    const flat = await household("Expiry flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, maya] = flat.people;
    const { data } = await proposeTimeZone(rahul, "Asia/Tokyo");
    const { id } = data as { id: string };
    const { data: row } = await adminClient().from("proposals").select("created_at, expires_at").eq("id", id).single();
    expect(new Date(row!.expires_at).getTime() - new Date(row!.created_at).getTime()).toBe(7 * 24 * 3600 * 1000);

    await adminClient()
      .from("proposals")
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq("id", id);
    expect((await vote(maya, id, true)).data).toEqual({ status: "expired", closed: true });
    expect((await proposal(rahul.account.client, id)).status).toBe("expired");
    expect(await timeZone(flat.id)).toBe("UTC");
    expect((await latestActivity(rahul.account.client, flat.id))[0].kind).toBe("vote_expired");
    // An expired vote no longer blocks a new one.
    expect((await proposeTimeZone(maya, "Asia/Tokyo")).error).toBeNull();
  });

  it("is closed by a membership change: a newcomer joining invalidates the open vote", async () => {
    const flat = await household("Roster flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, maya] = flat.people;
    const { data } = await proposeTimeZone(rahul, "Asia/Tokyo");
    const { id } = data as { id: string };

    const newcomer = await join(flat.id, maya, await person("Dev"));
    expect((await proposal(rahul.account.client, id)).status).toBe("invalidated");
    expect((await latestActivity(rahul.account.client, flat.id, 3)).map((a) => a.kind)).toContain("vote_invalidated");
    expect((await vote(maya, id, true)).data).toEqual({ status: "invalidated", closed: true });
    expect((await vote(newcomer, id, true)).data).toEqual({ status: "invalidated", closed: true });
    expect(await timeZone(flat.id)).toBe("UTC");
  });

  it("is closed when a Member leaves", async () => {
    const flat = await household("Leaver flat", ["Rahul", "Maya", "Sam"]);
    const [rahul, , sam] = flat.people;
    const { data } = await proposeTimeZone(rahul, "Asia/Tokyo");
    const { id } = data as { id: string };
    await adminClient()
      .from("members")
      .update({ left_at: new Date().toISOString(), left_reason: "left" })
      .eq("id", sam.member);
    expect((await proposal(rahul.account.client, id)).status).toBe("invalidated");
  });

  it("counts one vote per person, even when the same person votes twice at once", async () => {
    const flat = await household("Race flat", ["Rahul", "Maya", "Sam", "Dev", "Priya"]);
    const [rahul, maya] = flat.people;
    const { data } = await proposeTimeZone(rahul, "Asia/Tokyo");
    const { id } = data as { id: string };
    const tabs = await Promise.all([maya.account.newClient(), maya.account.newClient()]);
    const results = await Promise.all(tabs.map((client) => vote(maya, id, true, client)));
    expect(results.filter((r) => r.error === null)).toHaveLength(1);
    expect(results.find((r) => r.error)?.error?.message).toBe("already_voted");

    const { data: votes } = await rahul.account.client
      .from("proposal_votes")
      .select("member_id, vote")
      .eq("proposal_id", id)
      .not("vote", "is", null);
    expect(votes).toHaveLength(2); // Rahul's and Maya's
    expect((await proposal(rahul.account.client, id)).status).toBe("open"); // 2 of 5 isn't more than half
  });

  it("shows votes only to current Members of the Household", async () => {
    const flat = await household("Private flat", ["Rahul", "Maya"]);
    const { data } = await proposeTimeZone(flat.people[0], "Asia/Tokyo");
    const outsider = await person("Priya");
    const { data: seen } = await outsider.client.from("proposals").select("id").eq("id", (data as { id: string }).id);
    expect(seen).toEqual([]);
    expectRpcError(await vote({ account: outsider, member: flat.people[1].member }, (data as { id: string }).id, true), "not_allowed");
  });
});
