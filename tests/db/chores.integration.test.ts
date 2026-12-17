/**
 * Seam 2: the Chore functions (add, edit, delete, assign, set done), through
 * supabase-js as a signed-in test Account acting as Demo members.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, weekStart } from "@/lib/rules";
import {
  adminClient,
  anonClient,
  createTestAccount,
  deleteTestAccounts,
  serverToday,
  type TestAccount,
} from "../helpers/supabase";

interface Chore {
  id: string;
  household_id: string;
  name: string;
  room: string | null;
  notes: string | null;
  due_date: string;
  effort: number;
  assignee_id: string | null;
  done: boolean;
  deleted_at: string | null;
}

interface Activity {
  id: number;
  actor_member_id: string | null;
  actor_account_id: string | null;
  kind: string;
  chore_id: string | null;
  summary: string;
  changes: Record<string, { old: unknown; new: unknown }> | null;
  snapshot: Record<string, unknown> | null;
}

const today = serverToday();
const thisMonday = weekStart(today);

/** How a date reads in an Activity log summary, e.g. "Wed 16 Dec". */
const label = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

describe("Chore functions", () => {
  let owner: TestAccount;
  let other: TestAccount;
  let household: string;
  let otherHousehold: string;
  const member: Record<string, string> = {};
  let otherYou: string;

  beforeAll(async () => {
    owner = await createTestAccount("Olive");
    other = await createTestAccount("Oscar");
    household = (await owner.client.rpc("create_my_demo", { p_today: today })).data as string;
    otherHousehold = (await other.client.rpc("create_my_demo", { p_today: today })).data as string;
    const { data } = await owner.client.from("members").select("id, display_name").eq("household_id", household);
    for (const m of data!) member[m.display_name] = m.id;
    const theirs = await other.client.from("members").select("id, display_name").eq("household_id", otherHousehold);
    otherYou = theirs.data!.find((m) => m.display_name === "Oscar")!.id;
  });

  afterAll(async () => {
    await deleteTestAccounts();
  });

  const c = () => owner.client;

  async function chore(id: string): Promise<Chore> {
    const { data, error } = await c().from("chores").select("*").eq("id", id).single();
    expect(error).toBeNull();
    return data as Chore;
  }

  async function lastActivity(client: SupabaseClient = c()): Promise<Activity> {
    const { data, error } = await client
      .from("activity")
      .select("*")
      .eq("household_id", household)
      .order("id", { ascending: false })
      .limit(1)
      .single();
    expect(error).toBeNull();
    return data as Activity;
  }

  async function activityCount(): Promise<number> {
    const { count } = await c()
      .from("activity")
      .select("id", { count: "exact", head: true })
      .eq("household_id", household);
    return count!;
  }

  function add(args: Record<string, unknown>, client: SupabaseClient = c()) {
    return client.rpc("add_chore", {
      p_actor: member.Olive,
      p_today: today,
      p_name: "Clean hob",
      p_due_date: addDays(thisMonday, 2),
      p_effort: 2,
      ...args,
    });
  }

  async function added(args: Record<string, unknown> = {}): Promise<string> {
    const { data, error } = await add(args);
    expect(error).toBeNull();
    return data as string;
  }

  describe("add_chore", () => {
    it("adds an Unassigned chore with trimmed text and logs who added it", async () => {
      const id = await added({ p_name: "  Clean hob  ", p_room: "Kitchen", p_notes: "  use the spray  " });
      expect(await chore(id)).toMatchObject({
        household_id: household,
        name: "Clean hob",
        room: "Kitchen",
        notes: "use the spray",
        due_date: addDays(thisMonday, 2),
        effort: 2,
        assignee_id: null,
        done: false,
        deleted_at: null,
      });
      expect(await lastActivity()).toMatchObject({
        kind: "chore_added",
        chore_id: id,
        actor_member_id: member.Olive,
        actor_account_id: owner.id,
        summary: "Olive added Clean hob",
      });
    });

    it("can assign the new Chore straight away, and blank Room and notes become empty", async () => {
      const id = await added({ p_name: "Iron shirts", p_assignee: member.Priya, p_room: "", p_notes: "   " });
      expect(await chore(id)).toMatchObject({ assignee_id: member.Priya, room: null, notes: null });
      expect((await lastActivity()).summary).toBe("Olive added Iron shirts for Priya");
    });

    it("accepts due dates from this Monday to next Sunday only", async () => {
      await added({ p_due_date: thisMonday });
      await added({ p_due_date: addDays(thisMonday, 13) });
      expect((await add({ p_due_date: addDays(thisMonday, -1) })).error?.message).toBe("due_outside_range");
      expect((await add({ p_due_date: addDays(thisMonday, 14) })).error?.message).toBe("due_outside_range");
    });

    it("refuses invalid input with a readable code, and adds nothing", async () => {
      const before = await activityCount();
      const cases: [Record<string, unknown>, string][] = [
        [{ p_name: "   " }, "invalid_name"],
        [{ p_name: "x".repeat(61) }, "invalid_name"],
        [{ p_notes: "x".repeat(201) }, "invalid_notes"],
        [{ p_room: "Garage" }, "invalid_room"],
        [{ p_effort: 0 }, "invalid_effort"],
        [{ p_effort: 4 }, "invalid_effort"],
        [{ p_assignee: otherYou }, "invalid_assignee"],
        [{ p_today: addDays(today, 3) }, "invalid_today"],
      ];
      for (const [args, code] of cases) {
        expect((await add(args)).error?.message, JSON.stringify(args)).toBe(code);
      }
      expect(await activityCount()).toBe(before);
    });

    it("accepts the longest allowed name and notes", async () => {
      const id = await added({ p_name: "n".repeat(60), p_notes: "x".repeat(200) });
      expect((await chore(id)).name).toHaveLength(60);
    });

    it("refuses to act as someone the caller can't act as", async () => {
      expect((await add({ p_actor: otherYou })).error?.message).toBe("not_allowed");
      expect((await add({}, anonClient())).error).not.toBeNull();
    });
  });

  describe("assign_chore", () => {
    const assign = (choreId: string, assignee: string, actor = member.Olive) =>
      c().rpc("assign_chore", { p_actor: actor, p_chore: choreId, p_assignee: assignee });

    it("assigns an Unassigned chore to anyone and logs it", async () => {
      const id = await added({ p_name: "Clean fridge" });
      expect((await assign(id, member.Priya)).error).toBeNull();
      expect((await chore(id)).assignee_id).toBe(member.Priya);
      expect(await lastActivity()).toMatchObject({
        kind: "chore_assigned",
        chore_id: id,
        actor_member_id: member.Olive,
        summary: "Olive assigned Clean fridge to Priya",
        changes: { assignee_id: { old: null, new: member.Priya } },
      });
    });

    it("lets a Member take a Chore themselves", async () => {
      const id = await added({ p_name: "Descale kettle" });
      expect((await assign(id, member.Dev, member.Dev)).error).toBeNull();
      expect((await lastActivity()).summary).toBe("Dev took Descale kettle");
    });

    it("refuses an already assigned Chore, so an Assignee never changes this way", async () => {
      const id = await added({ p_assignee: member.Sam });
      const before = await activityCount();
      expect((await assign(id, member.Priya)).error?.message).toBe("already_assigned");
      expect((await chore(id)).assignee_id).toBe(member.Sam);
      expect(await activityCount()).toBe(before);
    });

    it("lets only one of two assignments sent at the same moment succeed", async () => {
      const id = await added();
      const results = await Promise.all([assign(id, member.Priya), assign(id, member.Dev, member.Dev)]);
      expect(results.filter((r) => r.error === null)).toHaveLength(1);
      expect(results.filter((r) => r.error?.message === "already_assigned")).toHaveLength(1);
      const { data } = await c().from("activity").select("id").eq("chore_id", id).eq("kind", "chore_assigned");
      expect(data).toHaveLength(1);
    });

    it("refuses a Member of another Household and someone else's Chore", async () => {
      const id = await added();
      expect((await assign(id, otherYou)).error?.message).toBe("invalid_assignee");
      const theirs = await other.client.rpc("add_chore", {
        p_actor: otherYou, p_today: today, p_name: "Theirs", p_due_date: today, p_effort: 1,
      });
      expect((await assign(theirs.data as string, member.Olive)).error?.message).toBe("chore_not_found");
      expect((await other.client.rpc("assign_chore", {
        p_actor: otherYou, p_chore: id, p_assignee: otherYou,
      })).error?.message).toBe("chore_not_found");
    });
  });

  describe("set_done", () => {
    const setDone = (choreId: string, done: boolean, actor: string) =>
      c().rpc("set_done", { p_actor: actor, p_chore: choreId, p_done: done });

    it("lets the Assignee complete and undo, keeping one log entry per real change", async () => {
      const id = await added({ p_name: "Water plants", p_assignee: member.Priya });

      expect((await setDone(id, true, member.Priya)).error).toBeNull();
      expect((await chore(id)).done).toBe(true);
      expect(await lastActivity()).toMatchObject({
        kind: "chore_done",
        chore_id: id,
        actor_member_id: member.Priya,
        summary: "Priya completed Water plants",
        changes: { done: { old: false, new: true } },
      });

      const before = await activityCount();
      expect((await setDone(id, true, member.Priya)).error).toBeNull();
      expect(await activityCount()).toBe(before);

      expect((await setDone(id, false, member.Priya)).error).toBeNull();
      expect((await chore(id)).done).toBe(false);
      expect(await lastActivity()).toMatchObject({
        kind: "chore_undone",
        summary: "Priya marked Water plants as not done",
        changes: { done: { old: true, new: false } },
      });
    });

    it("refuses anyone but the Assignee, including on an Unassigned chore", async () => {
      const id = await added({ p_assignee: member.Priya });
      const before = await activityCount();
      expect((await setDone(id, true, member.Olive)).error?.message).toBe("not_assignee");
      expect((await chore(id)).done).toBe(false);

      await setDone(id, true, member.Priya);
      expect((await setDone(id, false, member.Sam)).error?.message).toBe("not_assignee");
      expect((await chore(id)).done).toBe(true);

      const open = await added();
      expect((await setDone(open, true, member.Olive)).error?.message).toBe("not_assignee");
      expect(await activityCount()).toBe(before + 2);
    });
  });

  describe("edit_chore", () => {
    const edit = (choreId: string, args: Record<string, unknown> = {}) =>
      c().rpc("edit_chore", {
        p_actor: member.Dev,
        p_today: today,
        p_chore: choreId,
        p_name: "Clean hob",
        p_due_date: addDays(thisMonday, 2),
        p_effort: 2,
        p_room: null,
        p_notes: null,
        ...args,
      });

    it("changes name, due date, Effort, Room and notes, and logs every old → new value", async () => {
      const id = await added({ p_assignee: member.Priya });
      const due = addDays(thisMonday, 9);
      const result = await edit(id, {
        p_name: " Deep clean hob ",
        p_due_date: due,
        p_effort: 3,
        p_room: "Kitchen",
        p_notes: "degrease first",
      });
      expect(result.error).toBeNull();
      expect(await chore(id)).toMatchObject({
        name: "Deep clean hob",
        due_date: due,
        effort: 3,
        room: "Kitchen",
        notes: "degrease first",
        assignee_id: member.Priya,
      });
      expect(await lastActivity()).toMatchObject({
        kind: "chore_edited",
        chore_id: id,
        actor_member_id: member.Dev,
        summary:
          `Dev edited Clean hob: name Clean hob → Deep clean hob; ` +
          `due date ${label(addDays(thisMonday, 2))} → ${label(due)}; effort 2 → 3; ` +
          `room none → Kitchen; notes none → degrease first`,
        changes: {
          name: { old: "Clean hob", new: "Deep clean hob" },
          due_date: { old: addDays(thisMonday, 2), new: due },
          effort: { old: 2, new: 3 },
          room: { old: null, new: "Kitchen" },
          notes: { old: null, new: "degrease first" },
        },
      });
    });

    it("logs only the fields that changed, and nothing when nothing changed", async () => {
      const id = await added({ p_room: "Kitchen" });
      const before = await activityCount();
      expect((await edit(id, { p_room: "Kitchen" })).error).toBeNull();
      expect(await activityCount()).toBe(before);

      expect((await edit(id, { p_room: "" })).error).toBeNull();
      expect(await lastActivity()).toMatchObject({
        summary: "Dev edited Clean hob: room Kitchen → none",
        changes: { room: { old: "Kitchen", new: null } },
      });
    });

    it("can't change an Assignee", async () => {
      const id = await added({ p_assignee: member.Sam });
      const result = await edit(id, { p_assignee: member.Dev });
      expect(result.error).not.toBeNull();
      expect((await chore(id)).assignee_id).toBe(member.Sam);
    });

    it("refuses invalid input with a readable code, and changes nothing", async () => {
      const id = await added();
      const before = await activityCount();
      const cases: [Record<string, unknown>, string][] = [
        [{ p_name: "" }, "invalid_name"],
        [{ p_notes: "x".repeat(201) }, "invalid_notes"],
        [{ p_room: "Attic" }, "invalid_room"],
        [{ p_effort: 5 }, "invalid_effort"],
        [{ p_due_date: addDays(thisMonday, 14) }, "due_outside_range"],
        [{ p_due_date: addDays(thisMonday, -1) }, "due_outside_range"],
        [{ p_today: addDays(today, -3) }, "invalid_today"],
        [{ p_actor: otherYou }, "not_allowed"],
      ];
      for (const [args, code] of cases) {
        expect((await edit(id, args)).error?.message, JSON.stringify(args)).toBe(code);
      }
      expect(await chore(id)).toMatchObject({ name: "Clean hob", effort: 2, due_date: addDays(thisMonday, 2) });
      expect(await activityCount()).toBe(before);
    });

    it("keeps an earlier due date that isn't being changed", async () => {
      const id = await added();
      const lastWeek = addDays(thisMonday, -3);
      await adminClient().from("chores").update({ due_date: lastWeek }).eq("id", id);
      expect((await edit(id, { p_due_date: lastWeek, p_notes: "late" })).error).toBeNull();
      expect(await chore(id)).toMatchObject({ due_date: lastWeek, notes: "late" });
    });
  });

  describe("delete_chore", () => {
    const remove = (choreId: string, actor = member.Sam) =>
      c().rpc("delete_chore", { p_actor: actor, p_chore: choreId });

    it("soft-deletes any Chore and logs its full details", async () => {
      const id = await added({ p_name: "Sweep balcony", p_assignee: member.Priya, p_room: "Outdoors", p_notes: "and the steps" });
      const before = await chore(id);
      expect((await remove(id)).error).toBeNull();

      const after = await chore(id);
      expect(after.deleted_at).not.toBeNull();
      expect(after).toMatchObject({ name: "Sweep balcony", assignee_id: member.Priya });

      const entry = await lastActivity();
      expect(entry).toMatchObject({
        kind: "chore_deleted",
        chore_id: id,
        actor_member_id: member.Sam,
        summary: "Sam deleted Sweep balcony",
      });
      expect(entry.snapshot).toMatchObject({
        id,
        name: "Sweep balcony",
        room: "Outdoors",
        notes: "and the steps",
        due_date: before.due_date,
        effort: 2,
        assignee_id: member.Priya,
        done: false,
      });
    });

    it("leaves a deleted Chore alone: no second delete, edit, assignment or completion", async () => {
      const id = await added({ p_assignee: member.Priya });
      const open = await added();
      await remove(id);
      await remove(open);
      const before = await activityCount();
      expect((await remove(id)).error?.message).toBe("chore_deleted");
      expect((await c().rpc("edit_chore", {
        p_actor: member.Dev, p_today: today, p_chore: id, p_name: "Back", p_due_date: today,
        p_effort: 1, p_room: null, p_notes: null,
      })).error?.message).toBe("chore_deleted");
      expect((await c().rpc("set_done", { p_actor: member.Priya, p_chore: id, p_done: true })).error?.message)
        .toBe("chore_deleted");
      expect((await c().rpc("assign_chore", { p_actor: member.Olive, p_chore: open, p_assignee: member.Olive }))
        .error?.message).toBe("chore_deleted");
      expect(await activityCount()).toBe(before);
    });

    it("refuses someone else's Chore", async () => {
      const id = await added();
      const result = await other.client.rpc("delete_chore", { p_actor: otherYou, p_chore: id });
      expect(result.error?.message).toBe("chore_not_found");
      expect((await chore(id)).deleted_at).toBeNull();
    });
  });

  describe("restore_chore", () => {
    const restore = (choreId: string, actor = member.Dev, client: SupabaseClient = c()) =>
      client.rpc("restore_chore", { p_actor: actor, p_chore: choreId });

    it("lets any Member put a deleted Chore back exactly as it was and logs it", async () => {
      const id = await added({ p_name: "Dust shelves", p_assignee: member.Priya, p_room: "Living room", p_notes: "top ones too" });
      const before = await chore(id);
      await c().rpc("delete_chore", { p_actor: member.Sam, p_chore: id });

      expect((await restore(id)).error).toBeNull();

      const after = await chore(id);
      expect(after.deleted_at).toBeNull();
      expect(after).toMatchObject({
        name: "Dust shelves",
        room: "Living room",
        notes: "top ones too",
        due_date: before.due_date,
        effort: 2,
        assignee_id: member.Priya,
        done: false,
      });
      expect(await lastActivity()).toMatchObject({
        kind: "chore_restored",
        chore_id: id,
        actor_member_id: member.Dev,
        actor_account_id: owner.id,
        summary: "Dev restored Dust shelves",
      });
    });

    it("does nothing to a Chore that isn't deleted, and logs nothing", async () => {
      const id = await added();
      const before = await activityCount();
      expect((await restore(id)).error).toBeNull();
      expect((await chore(id)).deleted_at).toBeNull();
      expect(await activityCount()).toBe(before);
    });

    it("never brings back a request the deletion cancelled", async () => {
      const due = addDays(thisMonday, 3);
      const sams = await added({ p_name: "Wipe doors", p_assignee: member.Sam, p_due_date: due });
      const priyas = await added({ p_name: "Bleach sink", p_assignee: member.Priya, p_due_date: due });
      const sent = await c().rpc("request_swap", {
        p_actor: member.Sam, p_offered_chore: sams, p_requested_chore: priyas, p_note: null,
      });
      expect(sent.error).toBeNull();
      await c().rpc("delete_chore", { p_actor: member.Priya, p_chore: priyas });

      expect((await restore(priyas)).error).toBeNull();

      const { data } = await c().from("swap_requests").select("status, cancel_reason").eq("id", sent.data as string).single();
      expect(data).toMatchObject({ status: "cancelled", cancel_reason: "chore_deleted" });
    });

    it("refuses a Chore in someone else's demo", async () => {
      const id = await added();
      await c().rpc("delete_chore", { p_actor: member.Sam, p_chore: id });
      const result = await restore(id, otherYou, other.client);
      expect(result.error?.message).toBe("chore_not_found");
      expect((await chore(id)).deleted_at).not.toBeNull();
    });

    it("refuses to act as a Member of someone else's demo", async () => {
      const id = await added();
      await c().rpc("delete_chore", { p_actor: member.Sam, p_chore: id });
      const result = await restore(id, member.Dev, other.client);
      expect(result.error?.message).toBe("not_allowed");
      expect((await chore(id)).deleted_at).not.toBeNull();
    });
  });

  describe("a stranger acting as one of our Members", () => {
    it("is refused by every writing function, and nothing changes", async () => {
      const id = await added({ p_assignee: member.Sam });
      const before = await chore(id);
      const activity = await activityCount();
      const s = other.client;
      const calls = [
        add({ p_name: "Sneak" }, s),
        s.rpc("edit_chore", {
          p_actor: member.Olive,
          p_today: today,
          p_chore: id,
          p_name: "Sneak",
          p_due_date: before.due_date,
          p_effort: 1,
          p_room: null,
          p_notes: null,
        }),
        s.rpc("assign_chore", { p_actor: member.Olive, p_chore: id, p_assignee: member.Olive }),
        s.rpc("set_done", { p_actor: member.Sam, p_chore: id, p_done: true }),
        s.rpc("delete_chore", { p_actor: member.Sam, p_chore: id }),
        s.rpc("restore_chore", { p_actor: member.Sam, p_chore: id }),
      ];
      for (const result of await Promise.all(calls)) expect(result.error?.message).toBe("not_allowed");
      expect(await chore(id)).toEqual(before);
      expect(await activityCount()).toBe(activity);
    });
  });
});
