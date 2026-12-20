/**
 * Seam 2: weekly Schedules and Rotations (spec 4, S4-T6), through supabase-js
 * as signed-in test Accounts. A Schedule generates ordinary Chores for This
 * week and Next week, one per (Schedule, original occurrence date) however
 * often or concurrently generation runs; turns go round the Rotation in join
 * order, skip unavailable Members and never rewrite themselves after the fact.
 *
 * The clock can't be moved, so "a week passes" is arranged by moving a
 * Schedule and its Chores a week back with the admin client: the window then
 * holds one occurrence that has no Chore yet.
 * Decisions: docs/specs/01-database-design.md ("Spec 4 decisions: weekly Schedules").
 */
import { afterAll, describe, expect, it } from "vitest";
import { addDays } from "@/lib/rules";
import { zonedToday } from "@/lib/household/today";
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

// One Account per person, reused across Households, to stay within Auth's rate limits.
const pool = new Map<string, TestAccount>();
async function person(name: string): Promise<TestAccount> {
  if (!pool.has(name)) pool.set(name, await createTestAccount(name));
  return pool.get(name)!;
}

async function flat(name: string, names: string[]): Promise<Flat> {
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

async function createSchedule(
  who: Housemate,
  fields: { name?: string; startsOn?: string; members?: string[] | null; effort?: number; room?: string | null } = {},
) {
  return who.account.client.rpc("create_schedule", {
    p_actor: who.member,
    p_today: today,
    p_name: fields.name ?? "Bins",
    p_starts_on: fields.startsOn ?? today,
    p_effort: fields.effort ?? 2,
    p_room: fields.room ?? "Outdoors",
    p_notes: null,
    p_members: fields.members ?? null,
  });
}

async function schedule(who: Housemate, fields: Parameters<typeof createSchedule>[1] = {}): Promise<string> {
  const { data, error } = await createSchedule(who, fields);
  expect(error).toBeNull();
  return data as string;
}

async function generate(who: Housemate, household: string, day = today) {
  return who.account.client.rpc("generate_schedule_chores", { p_household: household, p_today: day });
}

/** The Schedule's Chores (deleted ones too), by original occurrence date. */
async function occurrences(scheduleId: string) {
  const { data, error } = await adminClient()
    .from("chores")
    .select("id, name, due_date, effort, room, assignee_id, occurrence_on, deleted_at")
    .eq("schedule_id", scheduleId)
    .order("occurrence_on");
  expect(error).toBeNull();
  return data!;
}

/** "A week passes": the Schedule and its Chores move a week back. */
async function weekPasses(scheduleId: string) {
  const admin = adminClient();
  const { data: s } = await admin.from("schedules").select("starts_on, generate_from").eq("id", scheduleId).single();
  await admin
    .from("schedules")
    .update({ starts_on: addDays(s!.starts_on, -7), generate_from: addDays(s!.generate_from, -7) })
    .eq("id", scheduleId);
  for (const c of await occurrences(scheduleId)) {
    const { error } = await admin
      .from("chores")
      .update({ occurrence_on: addDays(c.occurrence_on!, -7), due_date: addDays(c.due_date, -7) })
      .eq("id", c.id);
    expect(error).toBeNull();
  }
}

async function unavailable(who: Housemate, startsOn: string, endsOn: string) {
  return who.account.client.rpc("add_unavailability", {
    p_actor: who.member,
    p_today: today,
    p_starts_on: startsOn,
    p_ends_on: endsOn,
  });
}

async function rotation(scheduleId: string): Promise<string[]> {
  const { data } = await adminClient()
    .from("schedule_rotations")
    .select("member_id")
    .eq("schedule_id", scheduleId)
    .order("position");
  return (data ?? []).map((r) => r.member_id);
}

async function kinds(household: string) {
  const { data } = await adminClient().from("activity").select("kind").eq("household_id", household).order("id");
  return (data ?? []).map((r) => r.kind as string);
}

afterAll(async () => {
  if (createdHouseholds.length) {
    const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
    expect(error).toBeNull();
  }
  await deleteTestAccounts();
});

describe("creating a weekly Schedule", () => {
  it("generates ordinary Chores for This week and Next week, taking turns in join order", async () => {
    const f = await flat("Schedule flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    const id = await schedule(ben, { name: "Bins", effort: 3, room: "Outdoors" });

    const chores = await occurrences(id);
    expect(chores).toMatchObject([
      { name: "Bins", due_date: today, occurrence_on: today, effort: 3, room: "Outdoors", assignee_id: ada.member },
      { name: "Bins", due_date: addDays(today, 7), occurrence_on: addDays(today, 7), assignee_id: ben.member },
    ]);
    // Ordinary Chores: Members see them on the board like any other.
    const { data: seen } = await ada.account.client.from("chores").select("id").eq("schedule_id", id);
    expect(seen).toHaveLength(2);
    expect(await kinds(f.id)).toEqual(expect.arrayContaining(["schedule_created", "chore_scheduled"]));

    // Generating again changes nothing.
    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });
    expect(await occurrences(id)).toHaveLength(2);
  });

  it("starts no earlier than today and checks the Chore fields and the Rotation", async () => {
    const f = await flat("Checks flat", ["Ada", "Ben"]);
    const [ada] = f.people;
    expectRpcError(await createSchedule(ada, { startsOn: addDays(today, -1) }), "invalid_start_date");
    expectRpcError(await createSchedule(ada, { name: "  " }), "invalid_name");
    expectRpcError(await createSchedule(ada, { effort: 4 }), "invalid_effort");
    // Choosing who takes turns is a Rotation group: Household Pro (custom-schedules.integration.test.ts).
    expectRpcError(await createSchedule(ada, { members: [f.people[1].member] }), "pro_required");
    await grantPro(f.id);
    expectRpcError(await createSchedule(ada, { members: [] }), "invalid_rotation");
    const other = await flat("Other flat", ["Cy"]);
    expectRpcError(await createSchedule(ada, { members: [other.people[0].member] }), "invalid_assignee");
  });

  it("generates nothing yet for a Schedule starting after Next week", async () => {
    const f = await flat("Later flat", ["Ada"]);
    const id = await schedule(f.people[0], { startsOn: addDays(today, 14) });
    expect(await occurrences(id)).toEqual([]);
  });
});

describe("generation", () => {
  it("creates one occurrence per date under concurrent calls after a week passes, continuing the turns", async () => {
    const f = await flat("Race flat", ["Ada", "Ben", "Cy"]);
    const [ada, ben, cy] = f.people;
    const id = await schedule(ada);
    expect((await occurrences(id)).map((c) => c.assignee_id)).toEqual([ada.member, ben.member]);

    await weekPasses(id);
    const results = await Promise.all([generate(ada, f.id), generate(ben, f.id), generate(cy, f.id), generate(ada, f.id)]);
    for (const r of results) expect(r.error).toBeNull();
    expect(results.reduce((n, r) => n + (r.data as { created: number }).created, 0)).toBe(1);

    const chores = await occurrences(id);
    expect(chores.map((c) => c.occurrence_on)).toEqual([addDays(today, -7), today, addDays(today, 7)]);
    expect(chores.map((c) => c.assignee_id)).toEqual([ada.member, ben.member, cy.member]);
  });

  it("never recreates an edited or deleted occurrence, and edits, swaps and completion don't rewrite later turns", async () => {
    const f = await flat("Edit flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    const id = await schedule(ada);
    const [first, second] = await occurrences(id);

    // Ada's occurrence moves to tomorrow and goes to Ben; Ben's is deleted.
    expect((await ada.account.client.rpc("edit_chore", {
      p_actor: ada.member, p_today: today, p_chore: first.id, p_name: "Bins (moved)",
      p_due_date: addDays(today, 1), p_effort: 1, p_room: null, p_notes: null,
    })).error).toBeNull();
    // An assigned Chore changes hands only through a request: Ben covers it.
    const cover = await ada.account.client.rpc("request_cover", { p_actor: ada.member, p_chore: first.id, p_recipient: ben.member, p_note: null });
    expect(cover.error).toBeNull();
    expect((await ben.account.client.rpc("accept_cover", { p_actor: ben.member, p_request: cover.data as string })).error).toBeNull();
    expect((await ben.account.client.rpc("delete_chore", { p_actor: ben.member, p_chore: second.id })).error).toBeNull();

    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });
    expect(await occurrences(id)).toHaveLength(2);

    // A week later the turn is still Ada's: the Rotation remembers turns, not Assignees.
    await weekPasses(id);
    expect((await generate(ada, f.id)).data).toEqual({ created: 1, more: false });
    const latest = (await occurrences(id)).at(-1)!;
    expect(latest).toMatchObject({ occurrence_on: addDays(today, 7), name: "Bins", assignee_id: ada.member });
  });

  it("creates one occurrence per date when the time zone changes", async () => {
    const f = await flat("Zone flat", ["Ada", "Ben"]);
    const [ada] = f.people;
    const id = await schedule(ada);
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"]) {
      expect((await adminClient().from("households").update({ time_zone: zone }).eq("id", f.id)).error).toBeNull();
      const result = await generate(ada, f.id, zonedToday(zone));
      expect(result.error).toBeNull();
    }
    const dates = (await occurrences(id)).map((c) => c.occurrence_on);
    expect(new Set(dates).size).toBe(dates.length);
    expect(dates).toEqual(expect.arrayContaining([today, addDays(today, 7)]));
  });

  it("refuses someone who can't see the Household", async () => {
    const f = await flat("Private flat", ["Ada"]);
    const stranger = await flat("Stranger flat", ["Zed"]);
    expectRpcError(await generate(stranger.people[0], f.id), "not_allowed");
  });
});

describe("unavailable dates", () => {
  it("skips an unavailable Member (inclusive dates) and continues after the Member selected", async () => {
    const f = await flat("Away flat", ["Ada", "Ben", "Cy"]);
    const [ada, ben, cy] = f.people;
    expect((await unavailable(ben, addDays(today, 7), addDays(today, 7))).error).toBeNull();
    const id = await schedule(ada);
    expect((await occurrences(id)).map((c) => c.assignee_id)).toEqual([ada.member, cy.member]);

    // After Cy comes Ada again; Ben's turn is skipped, not owed.
    await weekPasses(id);
    await generate(ada, f.id);
    expect((await occurrences(id)).at(-1)!.assignee_id).toBe(ada.member);
  });

  it("leaves the Chore Unassigned when everyone is away, and the turn waits", async () => {
    const f = await flat("Empty flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    expect((await unavailable(ada, today, today)).error).toBeNull();
    expect((await unavailable(ben, addDays(today, -2), today)).error).toBeNull();
    const id = await schedule(ada);
    expect((await occurrences(id)).map((c) => c.assignee_id)).toEqual([null, ada.member]);
  });

  it("only affects assignments made afterwards", async () => {
    const f = await flat("Late notice flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    const id = await schedule(ada);
    expect((await unavailable(ben, addDays(today, 7), addDays(today, 7))).error).toBeNull();
    expect((await occurrences(id)).map((c) => c.assignee_id)).toEqual([ada.member, ben.member]);
  });

  it("is each Member's own: valid ranges only, removable only by them", async () => {
    const f = await flat("Own dates flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    expectRpcError(await unavailable(ada, addDays(today, 3), addDays(today, 2)), "invalid_dates");
    expectRpcError(await unavailable(ada, addDays(today, -9), addDays(today, -2)), "invalid_dates");
    expectRpcError(await unavailable(ada, today, addDays(today, 400)), "invalid_dates");
    const { data: range } = await unavailable(ada, today, addDays(today, 2));
    expectRpcError(
      await ben.account.client.rpc("remove_unavailability", { p_actor: ben.member, p_unavailability: range }),
      "unavailability_not_found",
    );
    expect((await ada.account.client.rpc("remove_unavailability", { p_actor: ada.member, p_unavailability: range })).error).toBeNull();
    expect(await kinds(f.id)).toEqual(expect.arrayContaining(["unavailability_added", "unavailability_removed"]));
  });
});

describe("Rotations and membership", () => {
  it("appends a new Member to general Rotations only, and drops a leaver from every Rotation", async () => {
    const f = await flat("Roster flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    await grantPro(f.id);
    const general = await schedule(ada, { name: "Bins", startsOn: addDays(today, 14) });
    const subset = await schedule(ada, { name: "Hoover", startsOn: addDays(today, 14), members: [ben.member, ada.member] });
    // A Rotation group (Household Pro) takes turns in the order chosen.
    expect(await rotation(subset)).toEqual([ben.member, ada.member]);

    const cy = await join(f.id, ada, await person("Cy"));
    expect(await rotation(general)).toEqual([ada.member, ben.member, cy.member]);
    expect(await rotation(subset)).toEqual([ben.member, ada.member]);

    expect((await ben.account.client.rpc("leave_household", { p_actor: ben.member })).error).toBeNull();
    expect(await rotation(general)).toEqual([ada.member, cy.member]);
    expect(await rotation(subset)).toEqual([ada.member]);
  });
});

describe("a joiner after the last turn-taker leaves", () => {
  it("is next in line rather than reusing the leaver's place", async () => {
    const f = await flat("Turnover flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    const id = await schedule(ada);
    // Ada today, Ben next week: Ben, the last in the Rotation, took the latest turn.
    expect((await ben.account.client.rpc("leave_household", { p_actor: ben.member })).error).toBeNull();
    const cy = await join(f.id, ada, await person("Cy"));

    await weekPasses(id);
    await generate(ada, f.id);
    expect((await occurrences(id)).at(-1)!.assignee_id).toBe(cy.member);
  });
});

describe("stopping and archive", () => {
  it("stopping ends generation and keeps the Chores already made", async () => {
    const f = await flat("Stop flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    const id = await schedule(ada);
    expect((await ben.account.client.rpc("stop_schedule", { p_actor: ben.member, p_schedule: id })).error).toBeNull();
    await weekPasses(id);
    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });
    expect(await occurrences(id)).toHaveLength(2);
    expect(await kinds(f.id)).toContain("schedule_stopped");

    const other = await flat("Not yours flat", ["Zed"]);
    expectRpcError(
      await other.people[0].account.client.rpc("stop_schedule", { p_actor: other.people[0].member, p_schedule: id }),
      "schedule_not_found",
    );
  });

  it("generates nothing while archived and nothing for the archived period after restoring", async () => {
    const f = await flat("Archive flat", ["Ada", "Ben"]);
    const [ada] = f.people;
    const id = await schedule(ada);
    await weekPasses(id);
    const admin = adminClient();
    expect((await admin.from("households").update({ archived_at: new Date().toISOString() }).eq("id", f.id)).error).toBeNull();
    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });
    const { data: before } = await admin.from("schedules").select("next_position").eq("id", id).single();

    expect((await admin.from("households").update({ archived_at: null }).eq("id", f.id)).error).toBeNull();
    const { data: after } = await admin.from("schedules").select("generate_from, next_position").eq("id", id).single();
    expect(after).toEqual({ generate_from: today, next_position: before!.next_position });

    // Had it been restored after next week's date, that date would stay empty and use no turn.
    await admin.from("schedules").update({ generate_from: addDays(today, 8) }).eq("id", id);
    expect((await generate(ada, f.id)).data).toEqual({ created: 0, more: false });

    // Restored today: the missing occurrence in the window comes, with the turn it would have had.
    await admin.from("schedules").update({ generate_from: today }).eq("id", id);
    expect((await generate(ada, f.id)).data).toEqual({ created: 1, more: false });
    expect((await occurrences(id)).map((c) => c.occurrence_on)).toEqual([addDays(today, -7), today, addDays(today, 7)]);
  });

  it("refuses new Schedules in an archived Household", async () => {
    const f = await flat("Paused flat", ["Ada"]);
    await adminClient().from("households").update({ archived_at: new Date().toISOString() }).eq("id", f.id);
    expectRpcError(await createSchedule(f.people[0]), "household_archived");
  });
});
