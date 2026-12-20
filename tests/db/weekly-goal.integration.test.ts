/**
 * Seam 2: weekly goal and celebrations (spec 5, S5-T9), through supabase-js
 * as signed-in test Accounts. A Household opts in to one goal per
 * Monday–Sunday week: completed Effort over all non-deleted Effort due that
 * week, Unassigned chores included. The basic 100% goal is free; a custom
 * target and an agreed reward are Household Pro. The database records a
 * reached goal at most once per Household goal and week.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: weekly goal").
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";
import { grantPro } from "../helpers/pro";
import { addDays, weekStart } from "@/lib/rules";

const createdHouseholds: string[] = [];
const today = serverToday();
const thisMonday = weekStart(today);
const nextMonday = addDays(thisMonday, 7);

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

async function household(name: string, owner: TestAccount, others: TestAccount[] = []) {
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
  return { id: id as string, people };
}

/** Arranges Chores directly with the secret key. */
async function seedChores(
  householdId: string,
  rows: { effort: number; done?: boolean; assignee?: string | null; due?: string }[],
): Promise<string[]> {
  const { data, error } = await adminClient()
    .from("chores")
    .insert(
      rows.map((r, i) => ({
        household_id: householdId,
        name: `Chore ${i + 1}`,
        due_date: r.due ?? today,
        effort: r.effort,
        assignee_id: r.assignee ?? null,
        done: r.done ?? false,
      })),
    )
    .select("id");
  expect(error).toBeNull();
  return data!.map((r) => r.id);
}

/** 30 Effort due this week, 24 done, with an Unassigned chore still to do. */
async function seedTwentyFourOfThirty(householdId: string, assignee: string) {
  const done = await seedChores(householdId, Array.from({ length: 8 }, () => ({ effort: 3, done: true, assignee })));
  const [todo] = await seedChores(householdId, [{ effort: 3, assignee }]);
  const [unassigned] = await seedChores(householdId, [{ effort: 3, assignee: null }]);
  return { done, todo, unassigned };
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

function setGoal(who: Housemate, args: { week?: string; target?: number; reward?: string | null } = {}) {
  return who.account.client.rpc("set_weekly_goal", {
    p_actor: who.member,
    p_today: today,
    p_week_start: args.week ?? thisMonday,
    p_target_percent: args.target ?? 100,
    p_reward: args.reward ?? null,
  });
}

function progress(who: Housemate, householdId: string, week = thisMonday) {
  return who.account.client.rpc("weekly_goal_progress", { p_household: householdId, p_week_start: week });
}

function recordReached(who: Housemate) {
  return who.account.client.rpc("record_goal_reached", { p_actor: who.member, p_today: today });
}

async function reachedCount(householdId: string): Promise<number> {
  const { count } = await adminClient()
    .from("activity")
    .select("id", { count: "exact", head: true })
    .eq("household_id", householdId)
    .eq("kind", "goal_reached");
  return count ?? 0;
}

let asha: TestAccount;
let ben: TestAccount;
let cara: TestAccount;

beforeAll(async () => {
  asha = await createTestAccount("Asha");
  ben = await createTestAccount("Ben");
  cara = await createTestAccount("Cara");
});

afterAll(async () => {
  if (createdHouseholds.length) await adminClient().from("households").delete().in("id", createdHouseholds);
  await deleteTestAccounts();
});

describe("weekly goal progress", () => {
  it("24 of 30 Effort is 80%, Unassigned chores included", async () => {
    const h = await household("Eighty", asha);
    await seedTwentyFourOfThirty(h.id, h.people[0].member);
    // Next week's and deleted chores don't count.
    await seedChores(h.id, [{ effort: 3, due: nextMonday }]);
    const [gone] = await seedChores(h.id, [{ effort: 3 }]);
    await adminClient().from("chores").update({ deleted_at: new Date().toISOString() }).eq("id", gone);

    const { data, error } = await progress(h.people[0], h.id);
    expect(error).toBeNull();
    expect(data).toEqual({ done: 24, total: 30, percent: 80, reached: false, target_percent: 100, active: false });
  });

  it("an empty week has no progress", async () => {
    const h = await household("Empty", asha);
    expect((await setGoal(h.people[0])).error).toBeNull();
    const { data } = await progress(h.people[0], h.id);
    expect(data).toMatchObject({ done: 0, total: 0, percent: 0, reached: false, active: true });
    expect((await recordReached(h.people[0])).data).toMatchObject({ celebrated: false });
  });

  it("recomputes after completion, undo, deletion and restoration", async () => {
    const h = await household("Recompute", asha);
    const me = h.people[0];
    const [a, b] = await seedChores(h.id, [
      { effort: 2, assignee: me.member },
      { effort: 2, assignee: me.member },
    ]);
    const percent = async () => ((await progress(me, h.id)).data as { percent: number }).percent;

    expect((await me.account.client.rpc("set_done", { p_actor: me.member, p_chore: a, p_done: true })).error).toBeNull();
    expect(await percent()).toBe(50);
    await me.account.client.rpc("set_done", { p_actor: me.member, p_chore: a, p_done: false });
    expect(await percent()).toBe(0);
    await me.account.client.rpc("set_done", { p_actor: me.member, p_chore: a, p_done: true });
    expect((await me.account.client.rpc("delete_chore", { p_actor: me.member, p_chore: b })).error).toBeNull();
    expect(await percent()).toBe(100);
    expect((await me.account.client.rpc("restore_chore", { p_actor: me.member, p_chore: b })).error).toBeNull();
    expect(await percent()).toBe(50);
  });

  it("Weekly totals are unchanged: the goal writes nothing to Chores", async () => {
    const h = await household("Totals", asha);
    const [id] = await seedChores(h.id, [{ effort: 3, done: true, assignee: h.people[0].member }]);
    const before = (await adminClient().from("chores").select("*").eq("id", id).single()).data;
    await setGoal(h.people[0]);
    await recordReached(h.people[0]);
    expect((await adminClient().from("chores").select("*").eq("id", id).single()).data).toEqual(before);
  });
});

describe("setting the weekly goal", () => {
  it("any Member opts in to the free basic goal for this week or next week", async () => {
    const h = await household("Opt in", asha, [ben]);
    const { data, error } = await setGoal(h.people[1]);
    expect(error).toBeNull();
    expect(data).toMatchObject({ week_start: thisMonday, target_percent: 100, reward: null, active: true });
    expect((await setGoal(h.people[0], { week: nextMonday })).error).toBeNull();
    const { data: rows } = await h.people[0].account.client
      .from("household_goals")
      .select("week_start, target_percent, active")
      .eq("household_id", h.id)
      .order("week_start");
    expect(rows).toEqual([
      { week_start: thisMonday, target_percent: 100, active: true },
      { week_start: nextMonday, target_percent: 100, active: true },
    ]);
    const { data: log } = await adminClient().from("activity").select("kind, summary").eq("household_id", h.id).eq("kind", "goal_set").order("id");
    expect(log!.map((l) => l.summary)).toEqual([
      "Ben set this week's goal: 100% of the planned effort.",
      "Asha set next week's goal: 100% of the planned effort.",
    ]);
  });

  it("refuses other weeks, bad targets and money rewards", async () => {
    const h = await household("Checks", asha);
    await grantPro(h.id);
    expectRpcError(await setGoal(h.people[0], { week: addDays(thisMonday, -7) }), "invalid_week");
    expectRpcError(await setGoal(h.people[0], { week: addDays(thisMonday, 14) }), "invalid_week");
    expectRpcError(await setGoal(h.people[0], { week: addDays(thisMonday, 1) }), "invalid_week");
    expectRpcError(await setGoal(h.people[0], { target: 0 }), "invalid_goal_target");
    expectRpcError(await setGoal(h.people[0], { target: 101 }), "invalid_goal_target");
    expectRpcError(await setGoal(h.people[0], { reward: "₹500 each" }), "invalid_reward");
    expectRpcError(await setGoal(h.people[0], { reward: "x".repeat(81) }), "invalid_reward");
  });

  it("a custom target or a reward needs Household Pro, checked in the database", async () => {
    const h = await household("Free goal", asha);
    expectRpcError(await setGoal(h.people[0], { target: 80 }), "pro_required");
    expectRpcError(await setGoal(h.people[0], { reward: "Choose movie night" }), "pro_required");
    await grantPro(h.id);
    const { data, error } = await setGoal(h.people[0], { target: 80, reward: " Choose movie night " });
    expect(error).toBeNull();
    expect(data).toMatchObject({ target_percent: 80, reward: "Choose movie night" });
  });

  it("stopping turns this week's goal off; opting in again keeps its record", async () => {
    const h = await household("Stop", asha);
    await setGoal(h.people[0]);
    const stop = () =>
      h.people[0].account.client.rpc("stop_weekly_goal", { p_actor: h.people[0].member, p_today: today, p_week_start: thisMonday });
    expect((await stop()).error).toBeNull();
    expect((await progress(h.people[0], h.id)).data).toMatchObject({ active: false });
    expectRpcError(await stop(), "goal_not_found");
  });

  it("refuses a Former Member, another Household's Member, and an archived Household", async () => {
    const h = await household("Gate", asha, [ben]);
    const other = await household("Other", cara);
    // Someone else's Member id: the database answers for the signed-in Account.
    expectRpcError(
      await cara.client.rpc("set_weekly_goal", {
        p_actor: h.people[0].member, p_today: today, p_week_start: thisMonday, p_target_percent: 100, p_reward: null,
      }),
      "not_allowed",
    );
    expectRpcError(await cara.client.rpc("weekly_goal_progress", { p_household: h.id, p_week_start: thisMonday }), "not_allowed");
    expect((await setGoal(other.people[0])).error).toBeNull();

    await adminClient().from("members").update({ left_at: new Date().toISOString(), left_reason: "left" }).eq("id", h.people[1].member);
    expectRpcError(await setGoal(h.people[1]), "not_allowed");

    await adminClient().from("households").update({ archived_at: new Date().toISOString() }).eq("id", h.id);
    expectRpcError(await setGoal(h.people[0]), "household_archived");
  });
});

describe("celebrations", () => {
  it("records a reached goal once per Household goal and week, through undo, redo and re-opting", async () => {
    const h = await household("Party", asha, [ben]);
    const [me, them] = h.people;
    const [a] = await seedChores(h.id, [{ effort: 2, assignee: me.member }]);
    await setGoal(me);
    expect((await recordReached(me)).data).toMatchObject({ celebrated: false });

    await me.account.client.rpc("set_done", { p_actor: me.member, p_chore: a, p_done: true });
    expect((await recordReached(me)).data).toEqual({ celebrated: true, week_start: thisMonday });
    // Duplicate calls (two Members' screens, duplicate live events) change nothing.
    expect((await recordReached(them)).data).toMatchObject({ celebrated: false });

    await me.account.client.rpc("set_done", { p_actor: me.member, p_chore: a, p_done: false });
    await me.account.client.rpc("set_done", { p_actor: me.member, p_chore: a, p_done: true });
    expect((await recordReached(me)).data).toMatchObject({ celebrated: false });

    await me.account.client.rpc("stop_weekly_goal", { p_actor: me.member, p_today: today, p_week_start: thisMonday });
    await setGoal(me);
    expect((await recordReached(me)).data).toMatchObject({ celebrated: false });
    expect(await reachedCount(h.id)).toBe(1);

    const { data } = await me.account.client.from("household_goals").select("celebrated_at").eq("household_id", h.id).single();
    expect(data!.celebrated_at).not.toBeNull();
  });

  it("a Pro target of 80% is reached at 24 of 30, Unassigned chore still to do", async () => {
    const h = await household("Pro party", asha);
    await grantPro(h.id);
    await seedTwentyFourOfThirty(h.id, h.people[0].member);
    // Setting the goal records it straight away when it's already reached.
    expect((await setGoal(h.people[0], { target: 80, reward: "Pizza night" })).error).toBeNull();
    expect(await reachedCount(h.id)).toBe(1);
    expect((await progress(h.people[0], h.id)).data).toMatchObject({ percent: 80, reached: true, target_percent: 80 });
  });

  it("never celebrates without an active goal, below the target, or for next week", async () => {
    const h = await household("Quiet", asha);
    const me = h.people[0];
    await seedChores(h.id, [{ effort: 1, done: true, assignee: me.member }]);
    expect((await recordReached(me)).data).toMatchObject({ celebrated: false });
    await seedChores(h.id, [{ effort: 1, done: true, assignee: me.member, due: nextMonday }]);
    await setGoal(me, { week: nextMonday });
    expect((await recordReached(me)).data).toMatchObject({ celebrated: false });
    expect(await reachedCount(h.id)).toBe(0);
  });

  it("each Member marks the celebration seen once, and keeps their own preferences", async () => {
    const h = await household("Seen", asha, [ben]);
    const [me, them] = h.people;
    await seedChores(h.id, [{ effort: 1, done: true, assignee: me.member }]);
    await setGoal(me);
    const seen = (who: Housemate) =>
      who.account.client.rpc("mark_celebration_seen", { p_actor: who.member, p_week_start: thisMonday });
    expect((await seen(me)).error).toBeNull();
    expect((await seen(me)).error).toBeNull();
    const { data: rows } = await me.account.client
      .from("goal_celebrations_seen")
      .select("member_id")
      .eq("household_id", h.id);
    expect(rows).toEqual([{ member_id: me.member }]);

    expect(
      (await them.account.client.rpc("set_celebration_preferences", {
        p_actor: them.member, p_show_celebrations: false, p_reduce_motion: true,
      })).error,
    ).toBeNull();
    const { data: prefs } = await them.account.client
      .from("celebration_preferences")
      .select("member_id, show_celebrations, reduce_motion")
      .eq("household_id", h.id);
    expect(prefs).toEqual([{ member_id: them.member, show_celebrations: false, reduce_motion: true }]);
    expectRpcError(
      await me.account.client.rpc("set_celebration_preferences", {
        p_actor: them.member, p_show_celebrations: true, p_reduce_motion: false,
      }),
      "not_allowed",
    );
  });

  it("a celebration is claimed once per Member, even from two tabs at once, and personal rows stay personal", async () => {
    const h = await household("Claim", asha, [ben]);
    const [me, them] = h.people;
    await seedChores(h.id, [{ effort: 1, done: true, assignee: me.member }]);
    await setGoal(me);
    await recordReached(me);
    const claim = (who: Housemate) =>
      who.account.client.rpc("claim_goal_celebration", { p_actor: who.member, p_week_start: thisMonday });
    const [first, second] = await Promise.all([claim(me), claim(me)]);
    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect([first.data, second.data].sort()).toEqual([false, true]);
    expect((await claim(me)).data).toBe(false);
    expect((await claim(them)).data).toBe(true);

    // Another Member's seen marks and preferences aren't readable.
    expect((await them.account.client.rpc("set_celebration_preferences", {
      p_actor: them.member, p_show_celebrations: false, p_reduce_motion: true,
    })).error).toBeNull();
    const { data: prefs } = await me.account.client.from("celebration_preferences").select("member_id").eq("household_id", h.id);
    expect(prefs).toEqual([]);
    const { data: seen } = await me.account.client.from("goal_celebrations_seen").select("member_id").eq("household_id", h.id);
    expect(seen).toEqual([{ member_id: me.member }]);
  });
});

describe("Demo household", () => {
  it("explores the Pro goal, and Reset demo puts back only the sample goal", async () => {
    const owner = await createTestAccount("Demo owner");
    const { data: demoId, error } = await owner.client.rpc("create_my_demo", { p_today: today });
    expect(error).toBeNull();
    const { data: you } = await adminClient()
      .from("members")
      .select("id")
      .eq("household_id", demoId as string)
      .eq("demo_slot", "you")
      .single();
    const demo: Housemate = { account: owner, member: you!.id };
    expect((await setGoal(demo, { target: 75, reward: "Takeaway night" })).error).toBeNull();
    expect((await owner.client.rpc("reset_demo", { p_household: demoId as string, p_today: today })).error).toBeNull();
    const { data: goals } = await owner.client
      .from("household_goals")
      .select("target_percent, reward")
      .eq("household_id", demoId as string);
    // The practised goal is gone; the Demo's sample goal (S5-T11) is back.
    expect(goals).toEqual([{ target_percent: 80, reward: "Choose movie night" }]);
  });
});
