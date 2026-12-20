/**
 * Skip and pause (spec 5, S5-T6, story 15), through supabase-js as signed-in
 * test Accounts. Both need Household Pro.
 *
 * - Skipping one occurrence consumes its turn and is remembered across
 *   regeneration. A future occurrence's turn is taken when generation
 *   reaches its date; a Chore already on the board is removed (its turn was
 *   taken when it was made). Completed and exchanged Chores can't be
 *   skipped, and a pending request is cancelled only once confirmed.
 * - Pausing generates nothing and freezes the next turn; resuming carries on
 *   from today, with no catch-up for the dates that passed. Chores already on
 *   the board stay.
 *
 * As in schedules.integration.test.ts the clock can't move, so "weeks pass"
 * moves a Schedule, its Chores and its skips back with the admin client.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: skip and pause").
 */
import { afterAll, describe, expect, it } from "vitest";
import { addDays } from "@/lib/rules";
import { pauseSchedule, skipOccurrence } from "@/lib/schedules/manage";
import { grantPro } from "../helpers/pro";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

// New Households here have no time zone: their calendar is UTC, like serverToday().
const today = serverToday();
const createdHouseholds: string[] = [];

interface Housemate {
  account: TestAccount;
  member: string;
}

interface Flat {
  id: string;
  people: Housemate[];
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

const pool = new Map<string, TestAccount>();
async function person(name: string): Promise<TestAccount> {
  if (!pool.has(name)) pool.set(name, await createTestAccount(name));
  return pool.get(name)!;
}

async function flat(name: string, names: string[], { pro = true } = {}): Promise<Flat> {
  const accounts: TestAccount[] = [];
  for (const n of names) accounts.push(await person(n));
  const { data: id, error } = await accounts[0].client.rpc("create_household", { p_name: name });
  expect(error).toBeNull();
  createdHouseholds.push(id as string);
  const people: Housemate[] = [{ account: accounts[0], member: await memberId(accounts[0], id as string) }];
  for (const account of accounts.slice(1)) people.push(await join(id as string, people[0], account));
  if (pro) await grantPro(id as string);
  return { id: id as string, people };
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

/** A weekly Schedule with everyone, from `startsOn` (default today), on that weekday unless `weekdays`. */
async function schedule(who: Housemate, o: { startsOn?: string; weekdays?: number[] } = {}): Promise<string> {
  const { data, error } = await who.account.client.rpc("create_schedule", {
    p_actor: who.member,
    p_today: today,
    p_name: "Bins",
    p_starts_on: o.startsOn ?? today,
    p_effort: 2,
    p_room: null,
    p_notes: null,
    p_members: null,
    p_weekdays: o.weekdays ?? null,
    p_interval_weeks: 1,
  });
  expect(error).toBeNull();
  return data as string;
}

const generate = (who: Housemate, household: string) =>
  who.account.client.rpc("generate_schedule_chores", { p_household: household, p_today: today });

/** `chore`: the Chore on the board the caller saw for that date (null: none); `cancelRequest`: the pending request confirmed. */
const skip = (who: Housemate, scheduleId: string, on: string, o: { chore?: string | null; cancelRequest?: string | null } = {}) =>
  who.account.client.rpc("skip_occurrence", {
    p_actor: who.member,
    p_today: today,
    p_schedule: scheduleId,
    p_occurrence_on: on,
    p_chore: o.chore ?? null,
    p_cancel_request: o.cancelRequest ?? null,
  });

const unskip = (who: Housemate, scheduleId: string, on: string) =>
  who.account.client.rpc("unskip_occurrence", { p_actor: who.member, p_today: today, p_schedule: scheduleId, p_occurrence_on: on });

const pause = (who: Housemate, scheduleId: string) =>
  who.account.client.rpc("pause_schedule", { p_actor: who.member, p_schedule: scheduleId });

const resume = (who: Housemate, scheduleId: string) =>
  who.account.client.rpc("resume_schedule", { p_actor: who.member, p_today: today, p_schedule: scheduleId });

/** The Schedule's Chores (deleted ones too): original date, Assignee, deleted or not. */
async function occurrences(scheduleId: string) {
  const { data, error } = await adminClient()
    .from("chores")
    .select("id, occurrence_on, due_date, assignee_id, deleted_at")
    .eq("schedule_id", scheduleId)
    .order("occurrence_on");
  expect(error).toBeNull();
  return data!.map((c) => ({
    id: c.id as string,
    on: c.occurrence_on as string,
    due: c.due_date as string,
    who: c.assignee_id as string | null,
    deleted: c.deleted_at !== null,
  }));
}

/** The live Chores: date and Assignee. */
const turns = async (scheduleId: string) =>
  (await occurrences(scheduleId)).filter((c) => !c.deleted).map(({ on, who }) => ({ on, who }));

async function previews(who: Housemate, household: string, count = 3) {
  const { data, error } = await who.account.client.rpc("schedule_previews", { p_household: household, p_today: today, p_count: count });
  expect(error).toBeNull();
  return data as Record<string, { date: string; member_id: string | null; skipped?: boolean }[]>;
}

/** "Weeks pass": the Schedule, its Chores and its skips move back that many weeks. */
async function weeksPass(scheduleId: string, weeks: number) {
  const admin = adminClient();
  const days = -7 * weeks;
  const { data: s } = await admin.from("schedules").select("starts_on, generate_from").eq("id", scheduleId).single();
  await admin
    .from("schedules")
    .update({ starts_on: addDays(s!.starts_on, days), generate_from: addDays(s!.generate_from, days) })
    .eq("id", scheduleId);
  for (const c of await occurrences(scheduleId)) {
    const { error } = await admin
      .from("chores")
      .update({ occurrence_on: addDays(c.on, days), due_date: addDays(c.due, days) })
      .eq("id", c.id);
    expect(error).toBeNull();
  }
  const { data: skips } = await admin.from("schedule_skips").select("id, occurrence_on").eq("schedule_id", scheduleId).order("occurrence_on");
  for (const k of skips ?? []) {
    const { error } = await admin.from("schedule_skips").update({ occurrence_on: addDays(k.occurrence_on, days) }).eq("id", k.id);
    expect(error).toBeNull();
  }
}

async function activityKinds(household: string): Promise<string[]> {
  const { data } = await adminClient().from("activity").select("kind").eq("household_id", household).order("id");
  return (data ?? []).map((a) => a.kind);
}

afterAll(async () => {
  if (createdHouseholds.length) {
    const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
    expect(error).toBeNull();
  }
  await deleteTestAccounts();
});

describe("who may skip and pause", () => {
  it("needs Household Pro, a current Member and an active Household", async () => {
    const free = await flat("Free skip flat", ["Ada", "Ben"], { pro: false });
    const [ada] = free.people;
    const id = await schedule(ada);
    expectRpcError(await skip(ada, id, addDays(today, 14)), "pro_required");
    expectRpcError(await pause(ada, id), "pro_required");
    expectRpcError(await resume(ada, id), "pro_required");
    expectRpcError(await unskip(ada, id, addDays(today, 14)), "pro_required");

    const pro = await flat("Pro skip flat", ["Cy"]);
    const [cy] = pro.people;
    const proId = await schedule(cy);
    // Ada is in another Household: Cy's Schedule isn't hers to act on.
    expectRpcError(await skip(ada, proId, addDays(today, 14)), "pro_required");
    expectRpcError(
      await ada.account.client.rpc("skip_occurrence", {
        p_actor: cy.member, p_today: today, p_schedule: proId, p_occurrence_on: addDays(today, 14), p_chore: null, p_cancel_request: null,
      }),
      "not_allowed",
    );
    await adminClient().from("households").update({ archived_at: new Date().toISOString() }).eq("id", pro.id);
    expectRpcError(await skip(cy, proId, addDays(today, 14)), "household_archived");
    expectRpcError(await pause(cy, proId), "household_archived");
  });

  it("the server's own checks refuse without Household Pro before calling the database", async () => {
    const free = await flat("Server skip flat", ["Ada"], { pro: false });
    const [ada] = free.people;
    const id = await schedule(ada);
    const input = { actorId: ada.member, today, scheduleId: id, occurrenceOn: addDays(today, 14), choreId: null, cancelRequestId: null };
    expect(await skipOccurrence(ada.account.client, input)).toEqual({ ok: false, code: "pro_required" });
    expect(await pauseSchedule(ada.account.client, { actorId: ada.member, scheduleId: id })).toEqual({ ok: false, code: "pro_required" });

    const pro = await flat("Server Pro skip flat", ["Ben"]);
    const [ben] = pro.people;
    const proId = await schedule(ben);
    expect(
      await skipOccurrence(ben.account.client, { ...input, actorId: ben.member, scheduleId: proId }),
    ).toMatchObject({ ok: true });
    expect(await pauseSchedule(ben.account.client, { actorId: ben.member, scheduleId: proId })).toEqual({ ok: true });
  });
});

describe("skipping a future occurrence", () => {
  it("consumes its turn when generation reaches it and stays skipped across regeneration", async () => {
    const f = await flat("Future skip flat", ["Ada", "Ben", "Cy"]);
    const [ada, ben, cy] = f.people;
    const id = await schedule(ada);
    expect(await turns(id)).toEqual([
      { on: today, who: ada.member },
      { on: addDays(today, 7), who: ben.member },
    ]);

    const skipped = addDays(today, 14);
    const result = await skip(ben, id, skipped);
    expect(result.error).toBeNull();
    expect(result.data).toEqual({ status: "skipped", chore_id: null });
    expect((await previews(ada, f.id))[id]).toEqual([
      { date: skipped, member_id: cy.member, skipped: true },
      { date: addDays(today, 21), member_id: ada.member },
      { date: addDays(today, 28), member_id: ben.member },
      { date: addDays(today, 35), member_id: cy.member },
    ]);
    expectRpcError(await skip(ada, id, skipped), "occurrence_skipped");

    // The skipped date reaches the board's window: no Chore, and Cy's turn is used up.
    await weeksPass(id, 1);
    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });
    await weeksPass(id, 1);
    expect((await generate(ada, f.id)).data).toEqual({ created: 1, more: false });
    expect((await turns(id)).map((t) => t.who)).toEqual([ada.member, ben.member, ada.member]);
    expect((await occurrences(id)).map((c) => c.on)).not.toContain(addDays(skipped, -14));
    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });
    // Once its turn is taken it can't be undone.
    expectRpcError(await unskip(ada, id, addDays(skipped, -14)), "skip_not_found");
    expect(await activityKinds(f.id)).toContain("occurrence_skipped");
  });

  it("can be undone before it's reached, and only real future occurrences can be skipped", async () => {
    const f = await flat("Undo skip flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    const id = await schedule(ada);
    const skipped = addDays(today, 14);
    expect((await skip(ada, id, skipped)).error).toBeNull();
    expect((await unskip(ben, id, skipped)).error).toBeNull();
    expect((await previews(ada, f.id))[id][0]).toEqual({ date: skipped, member_id: ada.member });
    expectRpcError(await unskip(ben, id, skipped), "skip_not_found");
    expect(await activityKinds(f.id)).toContain("occurrence_unskipped");

    expectRpcError(await skip(ada, id, addDays(today, 15)), "invalid_occurrence");
    expectRpcError(await skip(ada, id, addDays(today, -7)), "invalid_occurrence");
    expectRpcError(await skip(ada, id, addDays(today, 7 * 60)), "invalid_occurrence");
    expectRpcError(await skip(ada, crypto.randomUUID(), skipped), "schedule_not_found");
    // What the caller saw is checked: a Chore made since, or one that isn't there.
    const [first] = await occurrences(id);
    expectRpcError(await skip(ada, id, first.on), "occurrence_changed");
    expectRpcError(await skip(ada, id, addDays(today, 21), { chore: first.id }), "occurrence_changed");
    expect((await turns(id))[0]).toEqual({ on: today, who: ada.member });
  });
});

describe("skipping a Chore already on the board", () => {
  it("removes it, keeps later turns, survives regeneration and comes back when restored", async () => {
    const f = await flat("Board skip flat", ["Ada", "Ben", "Cy"]);
    const [ada, ben, cy] = f.people;
    const id = await schedule(ada);
    const [, second] = await occurrences(id);
    expect(second.who).toBe(ben.member);

    const result = await skip(cy, id, second.on, { chore: second.id });
    expect(result.error).toBeNull();
    expect(result.data).toEqual({ status: "skipped", chore_id: second.id });
    expect(await turns(id)).toEqual([{ on: today, who: ada.member }]);
    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });
    // Ben's turn was taken when the Chore was made: the next one is Cy's.
    expect((await previews(ada, f.id))[id][0]).toEqual({ date: addDays(today, 14), member_id: cy.member });

    // Restoring it undoes the skip; the turns stay as they are.
    expect((await ada.account.client.rpc("restore_chore", { p_actor: ada.member, p_chore: second.id })).error).toBeNull();
    expect((await turns(id)).map((t) => t.who)).toEqual([ada.member, ben.member]);
    expect((await skip(cy, id, second.on, { chore: second.id })).error).toBeNull();
    // Undoing from the Schedule brings it back too.
    expect((await unskip(ada, id, second.on)).error).toBeNull();
    expect((await turns(id)).map((t) => t.who)).toEqual([ada.member, ben.member]);
    await weeksPass(id, 1);
    expect((await generate(ada, f.id)).data).toEqual({ created: 1, more: false });
    expect((await turns(id)).at(-1)).toEqual({ on: addDays(today, 7), who: cy.member });
  });

  it("protects completed, exchanged and deleted Chores", async () => {
    const f = await flat("Protected flat", ["Ada", "Ben", "Cy"]);
    const [ada, ben, cy] = f.people;
    const id = await schedule(ada, { weekdays: undefined });
    const [first, second] = await occurrences(id);

    expect((await ada.account.client.rpc("set_done", { p_actor: ada.member, p_chore: first.id, p_done: true })).error).toBeNull();
    expectRpcError(await skip(ada, id, first.on, { chore: first.id }), "chore_done");

    const cover = await ben.account.client.rpc("request_cover", { p_actor: ben.member, p_chore: second.id, p_recipient: cy.member, p_note: null });
    expect(cover.error).toBeNull();
    expect((await cy.account.client.rpc("accept_cover", { p_actor: cy.member, p_request: cover.data as string })).error).toBeNull();
    expectRpcError(await skip(ada, id, second.on, { chore: second.id }), "chore_exchanged");

    const other = await schedule(ada, { startsOn: addDays(today, 1) });
    const [third] = await occurrences(other);
    expect((await ada.account.client.rpc("delete_chore", { p_actor: ada.member, p_chore: third.id })).error).toBeNull();
    expectRpcError(await skip(ada, other, third.on, { chore: third.id }), "chore_deleted");
  });

  it("warns before cancelling a pending request, and cancels it once confirmed", async () => {
    const f = await flat("Pending request flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    const id = await schedule(ada);
    const [first] = await occurrences(id);
    const cover = await ada.account.client.rpc("request_cover", { p_actor: ada.member, p_chore: first.id, p_recipient: ben.member, p_note: null });
    expect(cover.error).toBeNull();

    const asked = await skip(ben, id, first.on, { chore: first.id });
    expect(asked.error).toBeNull();
    expect(asked.data).toEqual({ status: "confirm", request_id: cover.data, request_kind: "cover" });
    // Confirming another request (say, one since replaced) asks again.
    const stale = await skip(ben, id, first.on, { chore: first.id, cancelRequest: crypto.randomUUID() });
    expect(stale.data).toMatchObject({ status: "confirm", request_id: cover.data });
    expect((await turns(id))[0]).toEqual({ on: today, who: ada.member });

    const confirmed = await skip(ben, id, first.on, { chore: first.id, cancelRequest: cover.data as string });
    expect(confirmed.error).toBeNull();
    expect(confirmed.data).toEqual({ status: "skipped", chore_id: first.id });
    const { data: request } = await adminClient().from("swap_requests").select("status, cancel_reason").eq("id", cover.data as string).single();
    expect(request).toEqual({ status: "cancelled", cancel_reason: "chore_deleted" });
    expect((await occurrences(id))[0].deleted).toBe(true);
  });
});

describe("pausing", () => {
  it("generates nothing and freezes the next turn; resuming carries on from today without catching up", async () => {
    const f = await flat("Pause flat", ["Ada", "Ben", "Cy"]);
    const [ada, ben, cy] = f.people;
    const id = await schedule(ada);
    expect((await pause(ben, id)).error).toBeNull();
    expect((await pause(ben, id)).error).toBeNull(); // already paused: nothing changes
    // Chores already on the board stay; nothing is previewed.
    expect((await turns(id)).map((t) => t.who)).toEqual([ada.member, ben.member]);
    expect((await previews(ada, f.id))[id]).toEqual([]);
    // A skip made while paused for a date that passes before resuming takes no turn.
    expect((await skip(ada, id, addDays(today, 14))).error).toBeNull();

    // Three weeks pass while paused: last week's date is never generated.
    await weeksPass(id, 3);
    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });
    expect((await resume(cy, id)).error).toBeNull();
    expect(await turns(id)).toEqual([
      { on: addDays(today, -21), who: ada.member },
      { on: addDays(today, -14), who: ben.member },
      { on: today, who: cy.member },
      { on: addDays(today, 7), who: ada.member },
    ]);
    expect((await resume(cy, id)).error).toBeNull(); // not paused: nothing changes
    expect(await activityKinds(f.id)).toEqual(expect.arrayContaining(["schedule_paused", "schedule_resumed"]));
  });

  it("is refused for a stopped Schedule, which a paused one can still become", async () => {
    const f = await flat("Stopped pause flat", ["Ada"]);
    const [ada] = f.people;
    const id = await schedule(ada);
    expect((await pause(ada, id)).error).toBeNull();
    expect((await ada.account.client.rpc("stop_schedule", { p_actor: ada.member, p_schedule: id })).error).toBeNull();
    expectRpcError(await resume(ada, id), "schedule_stopped");
    expectRpcError(await pause(ada, id), "schedule_stopped");
    expectRpcError(await skip(ada, id, addDays(today, 14)), "schedule_stopped");
  });
});
