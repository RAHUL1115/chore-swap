/**
 * Seam 2: badges (spec 5, S5-T10), through supabase-js as signed-in test
 * Accounts. Household Pro recognises two things: taking accepted cover and
 * completing a recurring Chore. One badge per qualifying action and
 * recipient; undo or deletion revokes it, redo or restoration brings the same
 * badge back, never a second award. Each Member sees only their own badges.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: badges").
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";
import { grantPro } from "../helpers/pro";

const createdHouseholds: string[] = [];
const today = serverToday();

interface Housemate {
  account: TestAccount;
  member: string;
}

interface BadgeRow {
  id: string;
  kind: string;
  member_id: string;
  chore_id: string;
  request_id: string | null;
  awarded_at: string;
  revoked_at: string | null;
  seen_at: string | null;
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

async function household(name: string, owner: TestAccount, others: TestAccount[], pro = true) {
  const { data: id, error } = await owner.client.rpc("create_household", { p_name: name });
  expect(error).toBeNull();
  createdHouseholds.push(id as string);
  const people: Housemate[] = [{ account: owner, member: await memberId(owner, id as string) }];
  for (const account of others) {
    const invite = await owner.client.rpc("create_invite", { p_actor: people[0].member, p_email: account.email });
    expect(invite.error).toBeNull();
    const joined = await account.client.rpc("accept_invite", { p_token: (invite.data as { token: string }).token });
    expect(joined.error).toBeNull();
    people.push({ account, member: await memberId(account, id as string) });
  }
  if (pro) await grantPro(id as string);
  return { id: id as string, people };
}

/** A Chore arranged with the secret key; recurring ones belong to a Schedule. */
async function chore(householdId: string, assignee: string | null, recurring: boolean, creator: string): Promise<string> {
  const admin = adminClient();
  let scheduleId: string | null = null;
  if (recurring) {
    const { data, error } = await admin
      .from("schedules")
      .insert({
        household_id: householdId,
        name: "Bins",
        effort: 1,
        starts_on: today,
        generate_from: today,
        is_general: false,
        created_by: creator,
        stopped_at: new Date().toISOString(),
        stopped_by: creator,
      })
      .select("id")
      .single();
    expect(error).toBeNull();
    scheduleId = data!.id;
  }
  const { data, error } = await admin
    .from("chores")
    .insert({
      household_id: householdId,
      name: recurring ? "Bins" : "Fix shelf",
      due_date: today,
      effort: 1,
      assignee_id: assignee,
      schedule_id: scheduleId,
      occurrence_on: recurring ? today : null,
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  return data!.id;
}

function setDone(who: Housemate, choreId: string, done: boolean) {
  return who.account.client.rpc("set_done", { p_actor: who.member, p_chore: choreId, p_done: done });
}

async function myBadges(who: Housemate, householdId: string): Promise<BadgeRow[]> {
  const { data, error } = await who.account.client
    .from("badges")
    .select("id, kind, member_id, chore_id, request_id, awarded_at, revoked_at, seen_at")
    .eq("household_id", householdId)
    .order("awarded_at");
  expect(error).toBeNull();
  return (data ?? []) as BadgeRow[];
}

async function allBadges(householdId: string): Promise<BadgeRow[]> {
  const { data, error } = await adminClient().from("badges").select("*").eq("household_id", householdId);
  expect(error).toBeNull();
  return (data ?? []) as BadgeRow[];
}

async function cover(from: Housemate, to: Housemate, choreId: string): Promise<string> {
  const asked = await from.account.client.rpc("request_cover", {
    p_actor: from.member,
    p_chore: choreId,
    p_recipient: to.member,
  });
  expect(asked.error).toBeNull();
  return asked.data as string;
}

function claim(who: Housemate) {
  return who.account.client.rpc("claim_badge_moments", { p_actor: who.member });
}

let asha: TestAccount;
let ben: TestAccount;

beforeAll(async () => {
  asha = await createTestAccount("Asha");
  ben = await createTestAccount("Ben");
});

afterAll(async () => {
  if (createdHouseholds.length) await adminClient().from("households").delete().in("id", createdHouseholds);
  await deleteTestAccounts();
});

describe("completing a recurring Chore", () => {
  it("awards the Assignee one badge that only they can see", async () => {
    const h = await household("Badge Flat", asha, [ben]);
    const [a, b] = h.people;
    const bins = await chore(h.id, a.member, true, a.member);

    expect((await setDone(a, bins, true)).error).toBeNull();

    const mine = await myBadges(a, h.id);
    expect(mine).toEqual([
      expect.objectContaining({ kind: "recurring_done", member_id: a.member, chore_id: bins, revoked_at: null, seen_at: null }),
    ]);
    expect(await myBadges(b, h.id)).toEqual([]);
  });

  it("gives nothing for a one-off Chore", async () => {
    const h = await household("One-off Flat", asha, []);
    const [a] = h.people;
    const shelf = await chore(h.id, a.member, false, a.member);
    expect((await setDone(a, shelf, true)).error).toBeNull();
    expect(await allBadges(h.id)).toEqual([]);
  });

  it("revokes on undo and brings the same badge back on redo, never a second award", async () => {
    const h = await household("Undo Flat", asha, []);
    const [a] = h.people;
    const bins = await chore(h.id, a.member, true, a.member);
    await setDone(a, bins, true);
    const [first] = await myBadges(a, h.id);

    await setDone(a, bins, false);
    expect((await myBadges(a, h.id))[0].revoked_at).not.toBeNull();

    await setDone(a, bins, true);
    const after = await myBadges(a, h.id);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: first.id, awarded_at: first.awarded_at, revoked_at: null });
  });

  it("revokes on deletion and brings the same badge back on restoration", async () => {
    const h = await household("Delete Flat", asha, [ben]);
    const [a, b] = h.people;
    const bins = await chore(h.id, a.member, true, a.member);
    await setDone(a, bins, true);
    const [first] = await myBadges(a, h.id);

    expect((await b.account.client.rpc("delete_chore", { p_actor: b.member, p_chore: bins })).error).toBeNull();
    expect((await myBadges(a, h.id))[0].revoked_at).not.toBeNull();

    expect((await b.account.client.rpc("restore_chore", { p_actor: b.member, p_chore: bins })).error).toBeNull();
    const after = await myBadges(a, h.id);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: first.id, revoked_at: null });
  });

  it("moves to whoever completes it after an undo, keeping the first badge revoked", async () => {
    const h = await household("Handover Flat", asha, [ben]);
    const [a, b] = h.people;
    const bins = await chore(h.id, a.member, true, a.member);
    await setDone(a, bins, true);
    await setDone(a, bins, false);
    const request = await cover(a, b, bins);
    expect((await b.account.client.rpc("accept_cover", { p_actor: b.member, p_request: request })).error).toBeNull();
    await setDone(b, bins, true);

    const rows = await allBadges(h.id);
    const done = rows.filter((r) => r.kind === "recurring_done");
    expect(done).toHaveLength(2);
    expect(done.find((r) => r.member_id === a.member)!.revoked_at).not.toBeNull();
    expect(done.find((r) => r.member_id === b.member)!.revoked_at).toBeNull();
  });
});

describe("taking accepted cover", () => {
  it("awards the Member who accepted, once, and nothing for a declined request", async () => {
    const h = await household("Cover Flat", asha, [ben]);
    const [a, b] = h.people;
    const shelf = await chore(h.id, a.member, false, a.member);
    const declined = await cover(a, b, shelf);
    await b.account.client.rpc("decline_cover", { p_actor: b.member, p_request: declined });
    expect(await allBadges(h.id)).toEqual([]);

    const request = await cover(a, b, shelf);
    await b.account.client.rpc("accept_cover", { p_actor: b.member, p_request: request });
    await b.account.client.rpc("accept_cover", { p_actor: b.member, p_request: request });

    expect(await myBadges(b, h.id)).toEqual([
      expect.objectContaining({ kind: "cover_taken", member_id: b.member, chore_id: shelf, request_id: request, revoked_at: null }),
    ]);
    expect(await myBadges(a, h.id)).toEqual([]);
  });

  it("revokes when the covered Chore is deleted and returns the same badge when restored", async () => {
    const h = await household("Cover Delete Flat", asha, [ben]);
    const [a, b] = h.people;
    const shelf = await chore(h.id, a.member, false, a.member);
    const request = await cover(a, b, shelf);
    await b.account.client.rpc("accept_cover", { p_actor: b.member, p_request: request });
    const [first] = await myBadges(b, h.id);

    await a.account.client.rpc("delete_chore", { p_actor: a.member, p_chore: shelf });
    expect((await myBadges(b, h.id))[0].revoked_at).not.toBeNull();
    await a.account.client.rpc("restore_chore", { p_actor: a.member, p_chore: shelf });
    expect(await myBadges(b, h.id)).toEqual([expect.objectContaining({ id: first.id, revoked_at: null })]);
  });

  it("counts cover and a recurring completion as separate badges for the same Chore", async () => {
    const h = await household("Both Flat", asha, [ben]);
    const [a, b] = h.people;
    const bins = await chore(h.id, a.member, true, a.member);
    const request = await cover(a, b, bins);
    await b.account.client.rpc("accept_cover", { p_actor: b.member, p_request: request });
    await setDone(b, bins, true);
    expect((await myBadges(b, h.id)).map((r) => r.kind).sort()).toEqual(["cover_taken", "recurring_done"]);
  });
});

describe("Household Pro", () => {
  it("awards nothing without Pro, and never retroactively after upgrading", async () => {
    const h = await household("Free Flat", asha, [ben], false);
    const [a, b] = h.people;
    const bins = await chore(h.id, a.member, true, a.member);
    await setDone(a, bins, true);
    const shelf = await chore(h.id, a.member, false, a.member);
    const request = await cover(a, b, shelf);
    await b.account.client.rpc("accept_cover", { p_actor: b.member, p_request: request });
    expect(await allBadges(h.id)).toEqual([]);

    await grantPro(h.id);
    await a.account.client.rpc("delete_chore", { p_actor: a.member, p_chore: bins });
    await a.account.client.rpc("restore_chore", { p_actor: a.member, p_chore: bins });
    expect(await allBadges(h.id)).toEqual([]);

    // A fresh completion after upgrading counts.
    await setDone(a, bins, false);
    await setDone(a, bins, true);
    expect(await myBadges(a, h.id)).toHaveLength(1);
  });
});

describe("the badge moment", () => {
  it("is claimed once per badge, by its recipient only, and not again after revoke and re-award", async () => {
    const h = await household("Moment Flat", asha, [ben]);
    const [a, b] = h.people;
    const bins = await chore(h.id, a.member, true, a.member);
    await setDone(a, bins, true);

    expect((await claim(b)).data).toEqual([]);
    const first = await claim(a);
    expect(first.error).toBeNull();
    expect(first.data).toEqual([expect.objectContaining({ kind: "recurring_done", chore_id: bins })]);
    expect((await claim(a)).data).toEqual([]);

    await setDone(a, bins, false);
    await setDone(a, bins, true);
    expect((await claim(a)).data).toEqual([]);
  });

  it("refuses to claim for someone else's Member", async () => {
    const h = await household("Forged Flat", asha, [ben]);
    const [a] = h.people;
    const result = await ben.client.rpc("claim_badge_moments", { p_actor: a.member });
    expect(result.error?.message).toBe("not_allowed");
  });
});

describe("Demo household", () => {
  it("earns badges like Pro and starts over on reset", async () => {
    const { data: demoId, error } = await asha.client.rpc("create_my_demo", { p_today: today });
    expect(error).toBeNull();
    const { data: you } = await adminClient()
      .from("members")
      .select("id")
      .eq("household_id", demoId as string)
      .eq("demo_slot", "you")
      .single();
    const me = { account: asha, member: you!.id };
    const bins = await chore(demoId as string, me.member, true, me.member);
    expect((await setDone(me, bins, true)).error).toBeNull();
    expect((await myBadges(me, demoId as string)).filter((b) => b.chore_id === bins)).toHaveLength(1);

    expect((await asha.client.rpc("reset_demo", { p_household: demoId, p_today: today })).error).toBeNull();
    expect((await myBadges(me, demoId as string)).filter((b) => b.seen_at === null)).toEqual([]);
    expect((await myBadges(me, demoId as string)).filter((b) => b.chore_id === bins)).toEqual([]);
  });

  it("gives the seeded recurring completion a badge already seen, so undo and redo never celebrate it", async () => {
    const { data: demoId } = await ben.client.rpc("create_my_demo", { p_today: today });
    const admin = adminClient();
    const { data: priya } = await admin
      .from("members")
      .select("id")
      .eq("household_id", demoId as string)
      .eq("demo_slot", "priya")
      .single();
    const { data: recycling } = await admin
      .from("chores")
      .select("id")
      .eq("household_id", demoId as string)
      .eq("name", "Take out recycling")
      .single();
    const asPriya = { account: ben, member: priya!.id };
    const seeded = await myBadges(asPriya, demoId as string);
    expect(seeded).toEqual([
      expect.objectContaining({ kind: "recurring_done", chore_id: recycling!.id, revoked_at: null, seen_at: expect.any(String) }),
    ]);

    await setDone(asPriya, recycling!.id, false);
    await setDone(asPriya, recycling!.id, true);
    expect((await claim(asPriya)).data).toEqual([]);
  });
});
