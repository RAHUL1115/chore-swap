/**
 * Seam 2: the database base and the Demo household, through supabase-js as
 * signed-in test Accounts.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, demoWeekStart, weeklyTotals, type RuleChore } from "@/lib/rules";
import {
  adminClient,
  anonClient,
  createTestAccount,
  deleteTestAccounts,
  serverToday,
  type TestAccount,
} from "../helpers/supabase";

const TABLES = ["households", "members", "chores", "swap_requests", "activity"] as const;

/** The owner's display name, which the "you" Demo member carries. */
const YOU = "Olive";

const DAY = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as const;

/** The spec's "Sample data" table: name, assignee, weekday, Effort, done. */
const SAMPLE: [string, string | null, keyof typeof DAY, number, boolean][] = [
  ["Clean bathroom", YOU, "Sat", 3, false],
  ["Take out bins", YOU, "Fri", 1, false],
  ["Water plants", YOU, "Tue", 1, true],
  ["Grocery run", YOU, "Mon", 2, true],
  ["Vacuum", "Dev", "Thu", 2, false],
  ["Wipe counters", "Dev", "Fri", 1, false],
  ["Wash dishes", "Dev", "Tue", 2, true],
  ["Wash towels", "Dev", "Sun", 2, false],
  ["Mop kitchen", "Priya", "Fri", 3, false],
  ["Take out recycling", "Priya", "Mon", 1, true],
  ["Dust living room", "Priya", "Wed", 1, false],
  ["Clean oven", "Sam", "Sat", 3, false],
  ["Clean windows", "Sam", "Thu", 2, false],
  ["Sweep balcony", "Sam", "Mon", 1, false],
  ["Clean fridge", null, "Sun", 2, false],
  ["Descale kettle", null, "Thu", 1, false],
];

/** The sample request history, oldest first, then the reset itself. */
const HISTORY = [
  "Sam asked Priya to swap Mop kitchen for Clean windows",
  `${YOU} asked Sam to swap Take out bins for Sweep balcony`,
  "Priya accepted Sam's swap: Mop kitchen for Clean windows",
  `Sam declined ${YOU}'s swap: Take out bins for Sweep balcony`,
  "Sam asked Dev to swap Clean oven for Wash towels",
  `Priya asked ${YOU} to swap Mop kitchen for Take out bins`,
];

interface Member {
  id: string;
  household_id: string;
  account_id: string | null;
  display_name: string;
  colour: string;
  demo_slot: string | null;
}

interface Chore {
  id: string;
  name: string;
  room: string | null;
  notes: string | null;
  due_date: string;
  effort: number;
  assignee_id: string | null;
  done: boolean;
  deleted_at: string | null;
}

async function createDemo(client: SupabaseClient, today = serverToday()): Promise<string> {
  const { data, error } = await client.rpc("create_my_demo", { p_today: today });
  expect(error).toBeNull();
  return data as string;
}

async function readDemo(client: SupabaseClient, householdId: string) {
  const [members, chores, requests, activity] = await Promise.all([
    client.from("members").select("*").eq("household_id", householdId),
    client.from("chores").select("*").eq("household_id", householdId),
    client.from("swap_requests").select("*").eq("household_id", householdId).order("created_at"),
    client.from("activity").select("*").eq("household_id", householdId).order("id"),
  ]);
  for (const r of [members, chores, requests, activity]) expect(r.error).toBeNull();
  const byId = new Map((members.data as Member[]).map((m) => [m.id, m.display_name]));
  const byName = new Map((members.data as Member[]).map((m) => [m.display_name, m.id]));
  return {
    members: members.data as Member[],
    chores: chores.data as Chore[],
    requests: requests.data!,
    activity: activity.data!,
    nameOf: (id: string | null) => (id === null ? null : byId.get(id)),
    idOf: (name: string) => byName.get(name)!,
  };
}

/** Asserts the exact sample data and its Weekly totals in the demo week for `today`. */
async function expectSampleData(client: SupabaseClient, householdId: string, today: string) {
  const monday = demoWeekStart(today);
  const demo = await readDemo(client, householdId);

  const actual = demo.chores
    .map((c) => [c.name, demo.nameOf(c.assignee_id), c.due_date, c.effort, c.done, c.deleted_at])
    .sort();
  const expected = SAMPLE.map(([name, who, day, effort, done]) => [
    name,
    who,
    addDays(monday, DAY[day]),
    effort,
    done,
    null,
  ]).sort();
  expect(actual).toEqual(expected);
  expect(demo.chores.find((c) => c.name === "Clean bathroom")!.notes).toBe("incl. shower screen");

  const totals = weeklyTotals(
    demo.chores.map(
      (c): RuleChore => ({
        id: c.id,
        name: c.name,
        dueDate: c.due_date,
        effort: c.effort as 1 | 2 | 3,
        assigneeId: c.assignee_id,
        done: c.done,
        deleted: c.deleted_at !== null,
      }),
    ),
    demo.members.map((m) => ({ id: m.id, name: m.display_name })),
    monday,
  );
  const named = Object.fromEntries(
    Object.entries(totals.byMember).map(([id, t]) => [demo.nameOf(id), t.total]),
  );
  expect(named).toEqual({ [YOU]: 7, Dev: 7, Priya: 5, Sam: 6 });
  expect(totals.unassigned).toBe(3);
  return demo;
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

describe("database base and Demo household", () => {
  let owner: TestAccount;
  let other: TestAccount;
  let ownerDemo: string;
  let otherDemo: string;

  beforeAll(async () => {
    owner = await createTestAccount(YOU);
    other = await createTestAccount("Oscar");
    ownerDemo = await createDemo(owner.client);
    otherDemo = await createDemo(other.client);
  });

  afterAll(async () => {
    await deleteTestAccounts();
  });

  describe("create_my_demo", () => {
    it("creates a private Demo household owned by the caller, with you (named after the owner), Dev, Priya and Sam and no Accounts", async () => {
      const { data: households } = await owner.client.from("households").select("*");
      expect(households).toHaveLength(1);
      expect(households![0]).toMatchObject({ id: ownerDemo, is_demo: true, owner: owner.id });

      const { members } = await readDemo(owner.client, ownerDemo);
      expect(members.map((m) => [m.demo_slot, m.display_name, m.colour, m.account_id]).sort()).toEqual([
        ["dev", "Dev", "m2", null],
        ["priya", "Priya", "m3", null],
        ["sam", "Sam", "m4", null],
        ["you", YOU, "m1", null],
      ]);
    });

    it("is one per Account: calling it again returns the same Demo household", async () => {
      const again = await createDemo(owner.client);
      expect(again).toBe(ownerDemo);
      const { data } = await owner.client.from("households").select("id");
      expect(data).toEqual([{ id: ownerDemo }]);
    });

    it("lays out the exact sample data in the demo week, with totals you 7, Dev 7, Priya 5, Sam 6, Unassigned 3", async () => {
      await expectSampleData(owner.client, ownerDemo, serverToday());
    });

    it("includes the request history: accepted, declined (you → Sam), Sam → Dev pending and Priya → you pending", async () => {
      const today = serverToday();
      const monday = demoWeekStart(today);
      const demo = await readDemo(owner.client, ownerDemo);
      const choreId = (name: string) => demo.chores.find((c) => c.name === name)!.id;
      expect(demo.requests).toHaveLength(4);
      const [accepted, declined, pending, priyas] = demo.requests;

      expect(accepted).toMatchObject({
        status: "accepted",
        sender_id: demo.idOf("Sam"),
        recipient_id: demo.idOf("Priya"),
        offered_chore_id: choreId("Mop kitchen"),
        requested_chore_id: choreId("Clean windows"),
        offered_snapshot: {
          name: "Mop kitchen",
          due_date: addDays(monday, DAY.Fri),
          effort: 3,
          assignee_id: demo.idOf("Sam"),
        },
        requested_snapshot: {
          name: "Clean windows",
          due_date: addDays(monday, DAY.Thu),
          effort: 2,
          assignee_id: demo.idOf("Priya"),
        },
        totals: { sender: { before: 7, after: 6 }, recipient: { before: 4, after: 5 } },
        resolved_by: demo.idOf("Priya"),
      });
      expect(accepted.resolved_at).not.toBeNull();

      expect(declined).toMatchObject({
        status: "declined",
        sender_id: demo.idOf(YOU),
        recipient_id: demo.idOf("Sam"),
        offered_chore_id: choreId("Take out bins"),
        requested_chore_id: choreId("Sweep balcony"),
        totals: null,
        resolved_by: demo.idOf("Sam"),
      });

      expect(pending).toMatchObject({
        status: "pending",
        sender_id: demo.idOf("Sam"),
        recipient_id: demo.idOf("Dev"),
        offered_chore_id: choreId("Clean oven"),
        requested_chore_id: choreId("Wash towels"),
        offered_snapshot: {
          name: "Clean oven",
          due_date: addDays(monday, DAY.Sat),
          effort: 3,
          assignee_id: demo.idOf("Sam"),
        },
        resolved_at: null,
      });

      expect(priyas).toMatchObject({
        status: "pending",
        sender_id: demo.idOf("Priya"),
        recipient_id: demo.idOf(YOU),
        offered_chore_id: choreId("Mop kitchen"),
        requested_chore_id: choreId("Take out bins"),
        offered_snapshot: {
          name: "Mop kitchen",
          due_date: addDays(monday, DAY.Fri),
          effort: 3,
          assignee_id: demo.idOf("Priya"),
        },
        requested_snapshot: {
          name: "Take out bins",
          due_date: addDays(monday, DAY.Fri),
          effort: 1,
          assignee_id: demo.idOf(YOU),
        },
        resolved_at: null,
      });
    });

    it("leaves you one request to reply to, and Dev one", async () => {
      const { requests, idOf } = await readDemo(owner.client, ownerDemo);
      const replyCount = (name: string) =>
        requests.filter((r) => r.status === "pending" && r.recipient_id === idOf(name)).length;
      expect([replyCount(YOU), replyCount("Dev"), replyCount("Priya"), replyCount("Sam")]).toEqual([1, 1, 0, 0]);
    });

    it("has matching Activity log entries, timestamped a few minutes earlier", async () => {
      const { activity, idOf } = await readDemo(owner.client, ownerDemo);
      expect(activity.map((a) => a.summary)).toEqual(HISTORY);
      expect(activity.map((a) => a.kind)).toEqual([
        "swap_requested",
        "swap_requested",
        "swap_accepted",
        "swap_declined",
        "swap_requested",
        "swap_requested",
      ]);
      expect(activity.map((a) => a.actor_member_id)).toEqual(
        ["Sam", YOU, "Priya", "Sam", "Sam", "Priya"].map(idOf),
      );
      const times = activity.map((a) => Date.parse(a.created_at));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(Date.now() - times[0]).toBeGreaterThan(60_000);
      expect(Date.now() - times[0]).toBeLessThan(60 * 60_000);
    });

    it("names the \"you\" Demo member \"You\" when the Account has no display name, and trims a long one to 30 characters", async () => {
      const admin = adminClient();
      const nameless = await createTestAccount();
      await admin.auth.admin.updateUserById(nameless.id, { user_metadata: { display_name: null } });
      const long = await createTestAccount("  " + "A".repeat(40));
      for (const [account, expected] of [
        [nameless, "You"],
        [long, "A".repeat(30)],
      ] as const) {
        const client = await account.newClient();
        const id = await createDemo(client);
        const { members } = await readDemo(client, id);
        expect(members.find((m) => m.demo_slot === "you")!.display_name).toBe(expected);
      }
    });

    it("gives every Demo member a slot, each slot once per Household, and real Members none", async () => {
      const admin = adminClient();
      const { members } = await readDemo(owner.client, ownerDemo);
      const attempts = [
        admin.from("members").insert({ household_id: ownerDemo, display_name: "Eve", colour: "m1" }),
        admin.from("members").insert({ household_id: ownerDemo, display_name: "Eve", colour: "m1", demo_slot: "dev" }),
        admin.from("members").update({ demo_slot: null }).eq("id", members[0].id),
        admin.from("members").update({ demo_slot: "nobody" }).eq("id", members[0].id),
      ];
      for (const result of await Promise.all(attempts)) expect(result.error).not.toBeNull();

      const { data: flat } = await admin.from("households").insert({ name: "Test flat", is_demo: false }).select().single();
      try {
        const slotted = await admin
          .from("members")
          .insert({ household_id: flat!.id, account_id: other.id, display_name: "Oscar", colour: "m1", demo_slot: "you" });
        expect(slotted.error).not.toBeNull();
      } finally {
        await admin.from("households").delete().eq("id", flat!.id);
      }
      expect((await readDemo(owner.client, ownerDemo)).members).toEqual(expect.arrayContaining(members));
    });

    it("refuses a 'today' more than a day away from the server's date", async () => {
      const fresh = await createTestAccount();
      const result = await fresh.client.rpc("create_my_demo", { p_today: addDays(serverToday(), 3) });
      expectRpcError(result, "invalid_today");
      const { data } = await fresh.client.from("households").select("id");
      expect(data).toEqual([]);
    });

    it("refuses a signed-out visitor", async () => {
      const result = await anonClient().rpc("create_my_demo", { p_today: serverToday() });
      expect(result.error).not.toBeNull();
    });
  });

  describe("reset_demo", () => {
    it("restores the exact sample data, keeps the Demo members, and ends the log with 'Demo reset' by the owner", async () => {
      const admin = adminClient();
      const before = await readDemo(owner.client, ownerDemo);
      // Mess the demo up behind the app's back (test-only secret key).
      await admin.from("chores").update({ done: true }).eq("id", before.chores.find((c) => c.name === "Vacuum")!.id);
      await admin.from("chores").delete().eq("household_id", ownerDemo).eq("name", "Clean fridge");
      await admin.from("swap_requests").update({ status: "declined", resolved_at: new Date().toISOString() }).eq("household_id", ownerDemo).eq("status", "pending");

      const tomorrow = addDays(serverToday(), 1);
      const result = await owner.client.rpc("reset_demo", { p_household: ownerDemo, p_today: tomorrow });
      expect(result.error).toBeNull();

      const after = await expectSampleData(owner.client, ownerDemo, tomorrow);
      // The Demo members stay, names included: you keep your name.
      const people = (d: typeof before) => d.members.map((m) => [m.id, m.demo_slot, m.display_name]).sort();
      expect(people(after)).toEqual(people(before));
      expect(after.members.find((m) => m.demo_slot === "you")!.display_name).toBe(YOU);
      expect(after.requests.map((r) => r.status)).toEqual(["accepted", "declined", "pending", "pending"]);

      expect(after.activity.map((a) => a.summary)).toEqual([...HISTORY, "Demo reset"]);
      const last = after.activity.at(-1)!;
      expect(last).toMatchObject({ kind: "demo_reset", actor_member_id: null, actor_account_id: owner.id });
      const sampleTimes = after.activity.slice(0, -1).map((a) => Date.parse(a.created_at));
      for (const t of sampleTimes) expect(t).toBeLessThan(Date.parse(last.created_at));
    });

    it("is owner only: another Account is refused and the demo is untouched", async () => {
      const result = await other.client.rpc("reset_demo", { p_household: ownerDemo, p_today: serverToday() });
      expectRpcError(result, "not_allowed");
      const { activity } = await readDemo(owner.client, ownerDemo);
      expect(activity.at(-1)!.summary).toBe("Demo reset");
      expect(activity.filter((a) => a.kind === "demo_reset")).toHaveLength(1);
    });

    it("refuses a 'today' more than a day away", async () => {
      const result = await owner.client.rpc("reset_demo", {
        p_household: ownerDemo,
        p_today: addDays(serverToday(), -2),
      });
      expectRpcError(result, "invalid_today");
    });
  });

  describe("who is acting", () => {
    it("lets the demo owner act as each Demo member", async () => {
      const { members } = await readDemo(owner.client, ownerDemo);
      expect(members).toHaveLength(4);
      for (const m of members) {
        const { data, error } = await owner.client.rpc("can_act_as", { p_member: m.id });
        expect(error).toBeNull();
        expect(data, m.display_name).toBe(true);
      }
    });

    it("never lets anyone act in someone else's demo", async () => {
      const { members } = await readDemo(owner.client, ownerDemo);
      for (const m of members) {
        const { data } = await other.client.rpc("can_act_as", { p_member: m.id });
        expect(data, m.display_name).toBe(false);
      }
    });

    it("lets a Member with an Account be acted as only by that Account", async () => {
      // A real Household arranged with the secret key (spec 2 adds the function for it).
      const admin = adminClient();
      const { data: household } = await admin
        .from("households")
        .insert({ name: "Test flat", is_demo: false })
        .select()
        .single();
      try {
        const { data: member } = await admin
          .from("members")
          .insert({ household_id: household!.id, account_id: other.id, display_name: "Oscar", colour: "m1" })
          .select()
          .single();

        expect((await other.client.rpc("can_act_as", { p_member: member!.id })).data).toBe(true);
        expect((await owner.client.rpc("can_act_as", { p_member: member!.id })).data).toBe(false);

        // Only its Member can read the real Household.
        expect((await other.client.from("members").select("id").eq("household_id", household!.id)).data).toHaveLength(1);
        expect((await owner.client.from("members").select("id").eq("household_id", household!.id)).data).toEqual([]);
      } finally {
        await admin.from("households").delete().eq("id", household!.id);
      }
    });

    it("refuses an unknown Member and a signed-out visitor", async () => {
      const { members } = await readDemo(owner.client, ownerDemo);
      expect((await owner.client.rpc("can_act_as", { p_member: crypto.randomUUID() })).data).toBe(false);
      expect((await anonClient().rpc("can_act_as", { p_member: members[0].id })).error).not.toBeNull();
    });
  });

  describe("reading", () => {
    it("nobody can read someone else's Demo household", async () => {
      for (const table of TABLES) {
        const key = table === "households" ? "id" : "household_id";
        const { data, error } = await other.client.from(table).select("*").eq(key, ownerDemo);
        expect(error, table).toBeNull();
        expect(data, table).toEqual([]);
      }
      const { data } = await other.client.from("households").select("id");
      expect(data).toEqual([{ id: otherDemo }]);
    });

    it("a signed-out visitor reads nothing", async () => {
      const anon = anonClient();
      for (const table of TABLES) {
        const { data } = await anon.from(table).select("*");
        expect(data ?? [], table).toEqual([]);
      }
    });
  });

  describe("writing", () => {
    it("Members can't insert, update or delete any table directly", async () => {
      const c = owner.client;
      const demo = await readDemo(c, ownerDemo);
      const chore = demo.chores[0];
      const attempts = [
        c.from("households").insert({ name: "Sneaky", is_demo: false }),
        c.from("households").update({ name: "Renamed" }).eq("id", ownerDemo),
        c.from("households").delete().eq("id", ownerDemo),
        c.from("members").insert({ household_id: ownerDemo, display_name: "Eve", colour: "m1" }),
        c.from("members").update({ display_name: "Eve" }).eq("household_id", ownerDemo),
        c.from("members").delete().eq("household_id", ownerDemo),
        c.from("chores").insert({ household_id: ownerDemo, name: "Sneaky", due_date: serverToday(), effort: 1 }),
        c.from("chores").update({ assignee_id: demo.idOf(YOU) }).eq("id", chore.id),
        c.from("chores").delete().eq("id", chore.id),
        c.from("swap_requests").update({ status: "accepted" }).eq("household_id", ownerDemo),
        c.from("swap_requests").delete().eq("household_id", ownerDemo),
      ];
      for (const result of await Promise.all(attempts)) expect(result.error).not.toBeNull();

      const after = await readDemo(c, ownerDemo);
      expect(after.chores).toEqual(expect.arrayContaining(demo.chores));
      expect(after.chores).toHaveLength(demo.chores.length);
      expect(after.members).toHaveLength(4);
      expect(after.requests).toEqual(demo.requests);
    });

    it("the Activity log can't be added to, changed or deleted by Members", async () => {
      const c = owner.client;
      const { activity } = await readDemo(c, ownerDemo);
      const results = await Promise.all([
        c.from("activity").insert({ household_id: ownerDemo, kind: "demo_reset", summary: "Forged" }),
        c.from("activity").update({ summary: "Rewritten" }).eq("household_id", ownerDemo),
        c.from("activity").delete().eq("household_id", ownerDemo),
      ]);
      for (const result of results) expect(result.error).not.toBeNull();
      expect((await readDemo(c, ownerDemo)).activity).toEqual(activity);
    });

    it("internal helpers can't be called by Members", async () => {
      for (const fn of ["lock_household", "write_activity", "seed_demo", "act_as"]) {
        const { error } = await owner.client.rpc(fn, {});
        expect(error, fn).not.toBeNull();
      }
      for (const fn of ["private.lock_household"]) {
        const { error } = await owner.client.schema("private").rpc(fn.split(".")[1], { p_household: ownerDemo });
        expect(error, fn).not.toBeNull();
      }
    });
  });
});
