/**
 * Custom Schedules and Rotation groups (spec 5, S5-T5, stories 13 and 14),
 * through supabase-js as signed-in test Accounts. Household Pro adds chosen
 * weekdays, a repeat every few weeks and an ordered Rotation group; a weekly
 * Schedule with everyone taking turns stays free. Turns go round the group
 * in the chosen order, skip unavailable Members within it, never include a
 * later joiner, and an empty group leaves the Chore Unassigned.
 *
 * As in schedules.integration.test.ts the clock can't move, so "weeks pass"
 * moves a Schedule and its Chores back with the admin client.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: custom Schedules").
 */
import { afterAll, describe, expect, it } from "vitest";
import { addDays, isoWeekday, weekStart } from "@/lib/rules";
import { createSchedule as createScheduleAs } from "@/lib/schedules/create";
import { grantPro } from "../helpers/pro";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

// New Households here have no time zone: their calendar is UTC, like serverToday().
const today = serverToday();
/** Next week's Monday: inside the generated window, never before today. */
const monday = addDays(weekStart(today), 7);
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

async function flat(name: string, names: string[], { pro = false } = {}): Promise<Flat> {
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

interface Options {
  name?: string;
  startsOn?: string;
  weekdays?: number[] | null;
  intervalWeeks?: number;
  members?: string[] | null;
}

async function createSchedule(who: Housemate, o: Options = {}) {
  return who.account.client.rpc("create_schedule", {
    p_actor: who.member,
    p_today: today,
    p_name: o.name ?? "Bins",
    p_starts_on: o.startsOn ?? monday,
    p_effort: 2,
    p_room: null,
    p_notes: null,
    p_members: o.members ?? null,
    p_weekdays: o.weekdays ?? null,
    p_interval_weeks: o.intervalWeeks ?? 1,
  });
}

async function schedule(who: Housemate, o: Options = {}): Promise<string> {
  const { data, error } = await createSchedule(who, o);
  expect(error).toBeNull();
  return data as string;
}

async function generate(who: Housemate, household: string) {
  return who.account.client.rpc("generate_schedule_chores", { p_household: household, p_today: today });
}

/** The Schedule's Chores (deleted ones too): original date and Assignee. */
async function occurrences(scheduleId: string) {
  const { data, error } = await adminClient()
    .from("chores")
    .select("id, occurrence_on, assignee_id")
    .eq("schedule_id", scheduleId)
    .order("occurrence_on");
  expect(error).toBeNull();
  return data!.map((c) => ({ id: c.id as string, on: c.occurrence_on as string, who: c.assignee_id as string | null }));
}

const turns = async (scheduleId: string) => (await occurrences(scheduleId)).map(({ on, who }) => ({ on, who }));

/** "Weeks pass": the Schedule and its Chores move back that many weeks. */
async function weeksPass(scheduleId: string, weeks: number) {
  const admin = adminClient();
  const days = -7 * weeks;
  const { data: s } = await admin.from("schedules").select("starts_on, generate_from").eq("id", scheduleId).single();
  await admin
    .from("schedules")
    .update({ starts_on: addDays(s!.starts_on, days), generate_from: addDays(s!.generate_from, days) })
    .eq("id", scheduleId);
  for (const c of await occurrences(scheduleId)) {
    const { data: chore } = await admin.from("chores").select("due_date").eq("id", c.id).single();
    const { error } = await admin
      .from("chores")
      .update({ occurrence_on: addDays(c.on, days), due_date: addDays(chore!.due_date, days) })
      .eq("id", c.id);
    expect(error).toBeNull();
  }
}

async function rotation(scheduleId: string): Promise<string[]> {
  const { data } = await adminClient()
    .from("schedule_rotations")
    .select("member_id")
    .eq("schedule_id", scheduleId)
    .order("position");
  return (data ?? []).map((r) => r.member_id);
}

afterAll(async () => {
  if (createdHouseholds.length) {
    const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
    expect(error).toBeNull();
  }
  await deleteTestAccounts();
});

describe("what stays free and what needs Household Pro", () => {
  it("a free Household sets up weekly Schedules with everyone, but not custom days, intervals or Rotation groups", async () => {
    const f = await flat("Free flat", ["Ada", "Ben"]);
    const [ada, ben] = f.people;
    const weekday = isoWeekday(monday);

    const weekly = await schedule(ada, { weekdays: [weekday] });
    expect(await turns(weekly)).toEqual([{ on: monday, who: ada.member }]);

    expectRpcError(await createSchedule(ada, { weekdays: [weekday, weekday + 1] }), "pro_required");
    expectRpcError(await createSchedule(ada, { weekdays: [weekday + 1] }), "pro_required");
    expectRpcError(await createSchedule(ada, { intervalWeeks: 2 }), "pro_required");
    expectRpcError(await createSchedule(ada, { members: [ben.member, ada.member] }), "pro_required");
  });

  it("a Rotation group made before Household Pro existed keeps generating", async () => {
    const f = await flat("Grandfathered flat", ["Ada", "Ben", "Cy"]);
    const [ada, ben, cy] = f.people;
    // As Spec 4's free "only the people I choose" left it: Ben and Cy, in join order.
    const admin = adminClient();
    const { data: s, error } = await admin
      .from("schedules")
      .insert({
        household_id: f.id, name: "Hoover", effort: 1, starts_on: monday, generate_from: monday,
        is_general: false, created_by: ada.member,
      })
      .select("id, weekdays, interval_weeks")
      .single();
    expect(error).toBeNull();
    expect(s).toMatchObject({ weekdays: [isoWeekday(monday)], interval_weeks: 1 });
    await admin.from("schedule_rotations").insert([
      { household_id: f.id, schedule_id: s!.id, member_id: ben.member, position: 1 },
      { household_id: f.id, schedule_id: s!.id, member_id: cy.member, position: 2 },
    ]);

    expect((await generate(ada, f.id)).data).toEqual({ created: 1, more: false });
    expect(await turns(s!.id)).toEqual([{ on: monday, who: ben.member }]);
  });

  it("an archived Household with Pro is told it's archived; checks come before Pro", async () => {
    const f = await flat("Archived Pro flat", ["Ada"], { pro: true });
    await adminClient().from("households").update({ archived_at: new Date().toISOString() }).eq("id", f.id);
    expectRpcError(await createSchedule(f.people[0], { intervalWeeks: 2 }), "household_archived");
    const free = await flat("Archived free flat", ["Ben"]);
    await adminClient().from("households").update({ archived_at: new Date().toISOString() }).eq("id", free.id);
    expectRpcError(await createSchedule(free.people[0], { intervalWeeks: 2 }), "household_archived");
  });

  it("checks weekdays, interval and the Rotation group", async () => {
    const f = await flat("Checks Pro flat", ["Ada", "Ben"], { pro: true });
    const [ada, ben] = f.people;
    expectRpcError(await createSchedule(ada, { weekdays: [] }), "invalid_weekdays");
    expectRpcError(await createSchedule(ada, { weekdays: [0] }), "invalid_weekdays");
    expectRpcError(await createSchedule(ada, { weekdays: [8] }), "invalid_weekdays");
    expectRpcError(await createSchedule(ada, { weekdays: [2, 2] }), "invalid_weekdays");
    expectRpcError(await createSchedule(ada, { intervalWeeks: 0 }), "invalid_interval");
    expectRpcError(await createSchedule(ada, { intervalWeeks: 53 }), "invalid_interval");
    expectRpcError(await createSchedule(ada, { members: [ben.member, ben.member] }), "invalid_rotation");
    expectRpcError(await createSchedule(ada, { members: [] }), "invalid_rotation");
    // Weekdays in any order are stored in calendar order.
    const id = await schedule(ada, { weekdays: [5, 1], startsOn: addDays(monday, 14) });
    const { data } = await adminClient().from("schedules").select("weekdays").eq("id", id).single();
    expect(data!.weekdays).toEqual([1, 5]);
  });
});

describe("selected weekdays every few weeks", () => {
  it("generates the chosen weekdays every other week, round the group in the chosen order", async () => {
    const f = await flat("Interval flat", ["Ada", "Ben", "Cy"], { pro: true });
    const [ada, ben, cy] = f.people;
    // Mondays and Thursdays every 2 weeks; Cy first, then Ada. Ben isn't in the group.
    const id = await schedule(ada, { weekdays: [1, 4], intervalWeeks: 2, members: [cy.member, ada.member] });
    expect(await rotation(id)).toEqual([cy.member, ada.member]);
    expect(await turns(id)).toEqual([
      { on: monday, who: cy.member },
      { on: addDays(monday, 3), who: ada.member },
    ]);

    // A week later: the week in between has nothing.
    await weeksPass(id, 1);
    expect((await generate(ben, f.id)).data).toEqual({ created: 0, more: false });

    // Two weeks after the start the next pair comes, continuing the turns.
    await weeksPass(id, 1);
    expect((await generate(ben, f.id)).data).toEqual({ created: 2, more: false });
    expect((await turns(id)).slice(2)).toEqual([
      { on: monday, who: cy.member },
      { on: addDays(monday, 3), who: ada.member },
    ]);
  });

  it("starts on the first chosen weekday on or after the start date", async () => {
    const f = await flat("Start flat", ["Ada"], { pro: true });
    // Starting next Wednesday with Mondays and Fridays: next Friday is first.
    const id = await schedule(f.people[0], { startsOn: addDays(monday, 2), weekdays: [1, 5] });
    expect((await turns(id)).map((t) => t.on)).toEqual([addDays(monday, 4)]);
  });
});

describe("Rotation groups", () => {
  it("skip an unavailable Member within the group only, and continue after whoever took it", async () => {
    const f = await flat("Away group flat", ["Ada", "Ben", "Cy"], { pro: true });
    const [ada, ben, cy] = f.people;
    const away = await cy.account.client.rpc("add_unavailability", {
      p_actor: cy.member, p_today: today, p_starts_on: monday, p_ends_on: monday,
    });
    expect(away.error).toBeNull();
    // Group Cy → Ada on Mondays and Thursdays. Cy is away on Monday: Ada, not Ben, takes it.
    const id = await schedule(ada, { weekdays: [1, 4], members: [cy.member, ada.member] });
    expect(await turns(id)).toEqual([
      { on: monday, who: ada.member },
      { on: addDays(monday, 3), who: cy.member },
    ]);
    expect((await turns(id)).some((t) => t.who === ben.member)).toBe(false);
  });

  it("never gain a later joiner; a leaver drops out; an empty group gives Unassigned chores", async () => {
    const f = await flat("Group roster flat", ["Ada", "Ben"], { pro: true });
    const [ada, ben] = f.people;
    const later = addDays(monday, 14);
    const general = await schedule(ada, { name: "Bins", startsOn: later });
    const group = await schedule(ada, { name: "Hoover", startsOn: later, members: [ben.member] });

    const cy = await join(f.id, ada, await person("Cy"));
    expect(await rotation(general)).toEqual([ada.member, ben.member, cy.member]);
    expect(await rotation(group)).toEqual([ben.member]);

    expect((await ben.account.client.rpc("leave_household", { p_actor: ben.member })).error).toBeNull();
    expect(await rotation(group)).toEqual([]);
    await weeksPass(group, 2);
    await generate(ada, f.id);
    expect(await turns(group)).toEqual([{ on: monday, who: null }]);
  });

  it("keep future turns when an occurrence changes hands or is deleted", async () => {
    const f = await flat("Keep turns flat", ["Ada", "Ben", "Cy"], { pro: true });
    const [ada, ben, cy] = f.people;
    // Every day of next week? Two days: Monday and Tuesday, group Ben → Cy → Ada.
    const id = await schedule(ada, { weekdays: [1, 2], members: [ben.member, cy.member, ada.member] });
    const [first, second] = await occurrences(id);
    expect([first.who, second.who]).toEqual([ben.member, cy.member]);

    // Ben's goes to Ada by cover; Cy's is deleted.
    const cover = await ben.account.client.rpc("request_cover", { p_actor: ben.member, p_chore: first.id, p_recipient: ada.member, p_note: null });
    expect(cover.error).toBeNull();
    expect((await ada.account.client.rpc("accept_cover", { p_actor: ada.member, p_request: cover.data as string })).error).toBeNull();
    expect((await cy.account.client.rpc("delete_chore", { p_actor: cy.member, p_chore: second.id })).error).toBeNull();

    await weeksPass(id, 1);
    expect((await generate(ada, f.id)).data).toEqual({ created: 2, more: false });
    expect((await turns(id)).slice(2)).toEqual([
      { on: monday, who: ada.member },
      { on: addDays(monday, 1), who: ben.member },
    ]);
  });
});

describe("previews", () => {
  it("preview a draft exactly as creating it generates, without writing anything", async () => {
    const f = await flat("Preview flat", ["Ada", "Ben", "Cy"], { pro: true });
    const [ada, ben, cy] = f.people;
    await ben.account.client.rpc("add_unavailability", {
      p_actor: ben.member, p_today: today, p_starts_on: addDays(monday, 3), p_ends_on: addDays(monday, 3),
    });
    const draft = { weekdays: [1, 4], members: [ben.member, cy.member] };
    const { data: preview, error } = await ada.account.client.rpc("preview_schedule", {
      p_household: f.id, p_today: today, p_starts_on: monday, p_weekdays: draft.weekdays,
      p_interval_weeks: 1, p_members: draft.members, p_count: 4,
    });
    expect(error).toBeNull();
    expect(preview).toEqual([
      { date: monday, member_id: ben.member },
      { date: addDays(monday, 3), member_id: cy.member },
      { date: addDays(monday, 7), member_id: ben.member },
      { date: addDays(monday, 10), member_id: cy.member },
    ]);
    const { count } = await adminClient().from("schedules").select("id", { count: "exact", head: true }).eq("household_id", f.id);
    expect(count).toBe(0);

    const id = await schedule(ada, draft);
    expect(await turns(id)).toEqual(
      (preview as { date: string; member_id: string }[]).slice(0, 2).map((p) => ({ on: p.date, who: p.member_id })),
    );
  });

  it("preview a Schedule's turns after the generated weeks, from its next turn", async () => {
    const f = await flat("Upcoming flat", ["Ada", "Ben"], { pro: true });
    const [ada, ben] = f.people;
    const id = await schedule(ada, { weekdays: [1, 4], members: [ben.member, ada.member] });
    const { data, error } = await ada.account.client.rpc("schedule_previews", { p_household: f.id, p_today: today, p_count: 3 });
    expect(error).toBeNull();
    expect((data as Record<string, unknown>)[id]).toEqual([
      { date: addDays(monday, 7), member_id: ben.member },
      { date: addDays(monday, 10), member_id: ada.member },
      { date: addDays(monday, 14), member_id: ben.member },
    ]);
  });

  it("count turns still to be generated in the window before previewing the ones after it", async () => {
    const f = await flat("Pending flat", ["Ada", "Ben", "Cy"], { pro: true });
    const [ada, ben, cy] = f.people;
    // A Schedule whose next Monday hasn't been generated yet (as when a batch ran out).
    const admin = adminClient();
    const { data: s } = await admin
      .from("schedules")
      .insert({
        household_id: f.id, name: "Mop", effort: 1, starts_on: monday, generate_from: monday,
        weekdays: [1], is_general: false, created_by: ada.member,
      })
      .select("id")
      .single();
    await admin.from("schedule_rotations").insert([
      { household_id: f.id, schedule_id: s!.id, member_id: ben.member, position: 1 },
      { household_id: f.id, schedule_id: s!.id, member_id: cy.member, position: 2 },
      { household_id: f.id, schedule_id: s!.id, member_id: ada.member, position: 3 },
    ]);
    const { data } = await ada.account.client.rpc("schedule_previews", { p_household: f.id, p_today: today, p_count: 2 });
    // Ben takes next Monday when it's generated, so the turns after it are Cy's then Ada's.
    expect((data as Record<string, unknown>)[s!.id]).toEqual([
      { date: addDays(monday, 7), member_id: cy.member },
      { date: addDays(monday, 14), member_id: ada.member },
    ]);
  });

  it("are refused to someone outside the Household", async () => {
    const f = await flat("Private preview flat", ["Ada"]);
    const stranger = await flat("Stranger preview flat", ["Zed"]);
    const z = stranger.people[0];
    expectRpcError(
      await z.account.client.rpc("preview_schedule", {
        p_household: f.id, p_today: today, p_starts_on: monday, p_weekdays: [1], p_interval_weeks: 1, p_members: null, p_count: 2,
      }),
      "not_allowed",
    );
    expectRpcError(await z.account.client.rpc("schedule_previews", { p_household: f.id, p_today: today, p_count: 2 }), "not_allowed");
  });
});

describe("the server's create action", () => {
  it("refuses custom options without Household Pro, and creates otherwise", async () => {
    const free = await flat("Server free flat", ["Ada", "Ben"]);
    const [ada, ben] = free.people;
    const input = {
      actorId: ada.member, today, name: "Bins", startsOn: monday, effort: 2, room: null, notes: null,
      weekdays: [isoWeekday(monday)], intervalWeeks: 1,
    };
    expect(await createScheduleAs(ada.account.client, { ...input, members: [ben.member] })).toEqual({ ok: false, code: "pro_required" });
    const made = await createScheduleAs(ada.account.client, { ...input, members: null });
    expect(made).toMatchObject({ ok: true });

    const pro = await flat("Server Pro flat", ["Cy", "Dee"], { pro: true });
    const [cy, dee] = pro.people;
    const grouped = await createScheduleAs(cy.account.client, {
      ...input, actorId: cy.member, members: [dee.member, cy.member], intervalWeeks: 2,
    });
    expect(grouped).toMatchObject({ ok: true });
  });
});
