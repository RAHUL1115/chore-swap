/**
 * Seam 2: the Swap functions (request, accept, decline, cancel) and automatic
 * cancellation, through supabase-js as signed-in test Accounts acting as Demo
 * members. The "you" Demo member carries the owner's name, Olive. Every block starts from a fresh reset of the sample data.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, demoWeekStart, swapPreview, weekStart, type Effort, type RuleChore } from "@/lib/rules";
import {
  adminClient,
  createTestAccount,
  deleteTestAccounts,
  serverToday,
  type TestAccount,
} from "../helpers/supabase";

interface Chore {
  id: string;
  name: string;
  due_date: string;
  effort: number;
  assignee_id: string | null;
  done: boolean;
  deleted_at: string | null;
}

interface SwapRequest {
  id: string;
  sender_id: string;
  recipient_id: string;
  offered_chore_id: string;
  requested_chore_id: string;
  offered_snapshot: Record<string, unknown>;
  requested_snapshot: Record<string, unknown>;
  note: string | null;
  status: string;
  cancel_reason: string | null;
  changed_fields: Record<string, Record<string, { when_requested: unknown; now: unknown }>> | null;
  totals: { sender: { before: number; after: number }; recipient: { before: number; after: number } } | null;
  resolved_at: string | null;
  resolved_by: string | null;
}

interface Activity {
  id: number;
  actor_member_id: string | null;
  actor_account_id: string | null;
  kind: string;
  chore_id: string | null;
  request_id: string | null;
  summary: string;
}

const today = serverToday();
const demoMonday = demoWeekStart(today);

describe("Swap functions", () => {
  let owner: TestAccount;
  let household: string;
  const member: Record<string, string> = {};
  const choreId: Record<string, string> = {};
  let samsRequest: string;

  const c = () => owner.client;

  async function reset(): Promise<void> {
    const { error } = await c().rpc("reset_demo", { p_household: household, p_today: today });
    expect(error).toBeNull();
    const { data } = await c().from("chores").select("id, name").eq("household_id", household);
    for (const k of Object.keys(choreId)) delete choreId[k];
    for (const ch of data!) choreId[ch.name] = ch.id;
    const pending = await c()
      .from("swap_requests")
      .select("id")
      .eq("household_id", household)
      .eq("status", "pending")
      .eq("sender_id", member.Sam)
      .single();
    samsRequest = pending.data!.id;
  }

  beforeAll(async () => {
    owner = await createTestAccount("Olive");
    household = (await c().rpc("create_my_demo", { p_today: today })).data as string;
    const { data } = await c().from("members").select("id, display_name").eq("household_id", household);
    for (const m of data!) member[m.display_name] = m.id;
  });

  afterAll(async () => {
    await deleteTestAccounts();
  });

  async function chore(name: string): Promise<Chore> {
    const { data, error } = await c().from("chores").select("*").eq("id", choreId[name]).single();
    expect(error).toBeNull();
    return data as Chore;
  }

  async function request(id: string): Promise<SwapRequest> {
    const { data, error } = await c().from("swap_requests").select("*").eq("id", id).single();
    expect(error).toBeNull();
    return data as SwapRequest;
  }

  async function activitySince(id: number): Promise<Activity[]> {
    const { data, error } = await c()
      .from("activity")
      .select("*")
      .eq("household_id", household)
      .gt("id", id)
      .order("id");
    expect(error).toBeNull();
    return data as Activity[];
  }

  async function lastActivityId(): Promise<number> {
    const { data } = await c()
      .from("activity")
      .select("id")
      .eq("household_id", household)
      .order("id", { ascending: false })
      .limit(1)
      .single();
    return data!.id as number;
  }

  /** "Needs your reply": pending requests where the Member is the recipient. */
  async function replyCount(name: string): Promise<number> {
    const { count } = await c()
      .from("swap_requests")
      .select("id", { count: "exact", head: true })
      .eq("household_id", household)
      .eq("recipient_id", member[name])
      .eq("status", "pending");
    return count!;
  }

  /** Weekly total for the demo week, from what a Member can read. */
  async function total(name: string): Promise<number> {
    const { data } = await c()
      .from("chores")
      .select("effort")
      .eq("household_id", household)
      .eq("assignee_id", member[name])
      .is("deleted_at", null)
      .gte("due_date", demoMonday)
      .lte("due_date", addDays(demoMonday, 6));
    return data!.reduce((sum, ch) => sum + (ch.effort as number), 0);
  }

  function requestSwap(actor: string, offered: string, requested: string, note?: string, client = c()) {
    return client.rpc("request_swap", {
      p_actor: member[actor],
      p_offered_chore: choreId[offered],
      p_requested_chore: choreId[requested],
      p_note: note ?? null,
    });
  }

  async function sent(actor: string, offered: string, requested: string, note?: string): Promise<string> {
    const { data, error } = await requestSwap(actor, offered, requested, note);
    expect(error).toBeNull();
    return data as string;
  }

  function accept(actor: string, id: string, client: SupabaseClient = c()) {
    return client.rpc("accept_swap", { p_actor: member[actor], p_request: id });
  }

  describe("request_swap", () => {
    beforeAll(reset);

    it("sends a pending request to the requested Chore's Assignee, with snapshots and a log entry", async () => {
      const since = await lastActivityId();
      const id = await sent("Olive", "Clean bathroom", "Vacuum", "  Away Saturday  ");
      const bathroom = await chore("Clean bathroom");
      const vacuum = await chore("Vacuum");
      expect(await request(id)).toMatchObject({
        sender_id: member.Olive,
        recipient_id: member.Dev,
        offered_chore_id: bathroom.id,
        requested_chore_id: vacuum.id,
        offered_snapshot: { name: "Clean bathroom", due_date: bathroom.due_date, effort: 3, assignee_id: member.Olive },
        requested_snapshot: { name: "Vacuum", due_date: vacuum.due_date, effort: 2, assignee_id: member.Dev },
        note: "Away Saturday",
        status: "pending",
        cancel_reason: null,
      });
      // Nothing moves until it's accepted.
      expect(bathroom.assignee_id).toBe(member.Olive);
      expect(vacuum.assignee_id).toBe(member.Dev);
      expect(await activitySince(since)).toMatchObject([
        {
          kind: "swap_requested",
          actor_member_id: member.Olive,
          actor_account_id: owner.id,
          request_id: id,
          chore_id: bathroom.id,
          summary: "Olive asked Dev to swap Clean bathroom for Vacuum",
        },
      ]);
    });

    it("refuses a request that breaks a rule, naming the rule", async () => {
      const cases: [string, string, string, string][] = [
        ["Olive", "Vacuum", "Mop kitchen", "not_assignee"],
        ["Olive", "Water plants", "Vacuum", "chore_done"],
        ["Olive", "Take out bins", "Wash dishes", "chore_done"],
        ["Olive", "Take out bins", "Clean fridge", "chore_unassigned"],
        ["Olive", "Take out bins", "Clean bathroom", "same_assignee"],
        ["Olive", "Take out bins", "Take out bins", "same_chore"],
        // Wash towels and Clean oven are in Sam's pending request.
        ["Olive", "Take out bins", "Wash towels", "chore_in_pending_request"],
        ["Priya", "Mop kitchen", "Clean oven", "chore_in_pending_request"],
        // Mop kitchen and Take out bins are in Priya's pending request.
        ["Priya", "Mop kitchen", "Sweep balcony", "chore_in_pending_request"],
        // Clean bathroom and Vacuum are in the request sent above.
        ["Olive", "Clean bathroom", "Dust living room", "chore_in_pending_request"],
        ["Priya", "Dust living room", "Vacuum", "chore_in_pending_request"],
      ];
      for (const [actor, offered, requested, code] of cases) {
        const { error } = await requestSwap(actor, offered, requested);
        expect(error?.message, `${actor}: ${offered} for ${requested}`).toBe(code);
      }
      const longNote = await requestSwap("Priya", "Dust living room", "Sweep balcony", "x".repeat(201));
      expect(longNote.error?.message).toBe("invalid_note");
    });

    it("refuses Chores due in different weeks, and allows uneven Effort", async () => {
      const otherWeek = demoMonday === weekStart(today) ? addDays(demoMonday, 7) : weekStart(today);
      const { data, error } = await c().rpc("add_chore", {
        p_actor: member.Priya,
        p_today: today,
        p_name: "Clean car",
        p_due_date: otherWeek,
        p_effort: 3,
        p_assignee: member.Priya,
      });
      expect(error).toBeNull();
      choreId["Clean car"] = data as string;
      expect((await requestSwap("Olive", "Take out bins", "Clean car")).error?.message).toBe("different_weeks");
      // Dust living room (1) for Clean windows (2).
      await sent("Priya", "Dust living room", "Clean windows");
    });

    it("lets only one of two requests for the same Chore sent at the same moment through", async () => {
      await reset();
      const tabB = await owner.newClient();
      const results = await Promise.all([
        requestSwap("Olive", "Clean bathroom", "Vacuum", undefined, c()),
        requestSwap("Priya", "Dust living room", "Vacuum", undefined, tabB),
      ]);
      expect(results.filter((r) => r.error === null)).toHaveLength(1);
      expect(results.filter((r) => r.error?.message === "chore_in_pending_request")).toHaveLength(1);
      const { count } = await c()
        .from("swap_requests")
        .select("id", { count: "exact", head: true })
        .eq("requested_chore_id", choreId.Vacuum)
        .eq("status", "pending");
      expect(count).toBe(1);
    });
  });

  describe("accept, decline and cancel", () => {
    beforeEach(reset);

    it("accept swaps both Assignees, records the totals and logs it once; a second Accept is a no-op", async () => {
      const since = await lastActivityId();
      const { data, error } = await accept("Dev", samsRequest);
      expect(error).toBeNull();
      // Clean oven (3) for Wash towels (2): Sam 6 → 5, Dev 7 → 8.
      const totals = { sender: { before: 6, after: 5 }, recipient: { before: 7, after: 8 } };
      expect(data).toEqual({ status: "accepted", totals });
      expect((await chore("Clean oven")).assignee_id).toBe(member.Dev);
      expect((await chore("Wash towels")).assignee_id).toBe(member.Sam);
      expect([await total("Sam"), await total("Dev")]).toEqual([5, 8]);
      expect(await request(samsRequest)).toMatchObject({ status: "accepted", totals, resolved_by: member.Dev });
      expect(await activitySince(since)).toMatchObject([
        {
          kind: "swap_accepted",
          actor_member_id: member.Dev,
          request_id: samsRequest,
          summary: "Dev accepted Sam's swap: Clean oven for Wash towels",
        },
      ]);

      const again = await accept("Dev", samsRequest);
      expect(again.data).toEqual({ status: "already_accepted", totals });
      expect(await activitySince(since)).toHaveLength(1);
      expect((await chore("Clean oven")).assignee_id).toBe(member.Dev);
    });

    it("accepting Priya's sample request moves you 7 → 9 and Priya 5 → 3", async () => {
      const { data: priyas } = await c()
        .from("swap_requests")
        .select("id")
        .eq("household_id", household)
        .eq("status", "pending")
        .eq("recipient_id", member.Olive)
        .single();
      expect(await replyCount("Olive")).toBe(1);
      const totals = { sender: { before: 5, after: 3 }, recipient: { before: 7, after: 9 } };
      expect((await accept("Olive", priyas!.id)).data).toEqual({ status: "accepted", totals });
      expect((await chore("Mop kitchen")).assignee_id).toBe(member.Olive);
      expect((await chore("Take out bins")).assignee_id).toBe(member.Priya);
      expect([await total("Olive"), await total("Priya")]).toEqual([9, 3]);
      expect(await replyCount("Olive")).toBe(0);
      // Sam's request to Dev is untouched.
      expect((await request(samsRequest)).status).toBe("pending");
    });

    it("two Accepts pressed at the same moment swap once", async () => {
      const since = await lastActivityId();
      const tabB = await owner.newClient();
      const results = await Promise.all([accept("Dev", samsRequest, c()), accept("Dev", samsRequest, tabB)]);
      expect(results.map((r) => (r.data as { status: string }).status).sort()).toEqual([
        "accepted",
        "already_accepted",
      ]);
      expect(await activitySince(since)).toHaveLength(1);
      expect((await chore("Clean oven")).assignee_id).toBe(member.Dev);
    });

    it("decline moves nothing and logs it; a declined request can't then be accepted", async () => {
      const since = await lastActivityId();
      const decline = () => c().rpc("decline_swap", { p_actor: member.Dev, p_request: samsRequest });
      expect((await decline()).error).toBeNull();
      expect(await request(samsRequest)).toMatchObject({ status: "declined", resolved_by: member.Dev });
      expect((await chore("Clean oven")).assignee_id).toBe(member.Sam);
      expect((await chore("Wash towels")).assignee_id).toBe(member.Dev);
      expect((await accept("Dev", samsRequest)).data).toEqual({ status: "declined", reason: null });
      // Declining again does nothing.
      expect((await decline()).error).toBeNull();
      expect(await activitySince(since)).toMatchObject([
        {
          kind: "swap_declined",
          actor_member_id: member.Dev,
          summary: "Dev declined Sam's swap: Clean oven for Wash towels",
        },
      ]);
    });

    it("cancel, then Accept: the cancellation stands", async () => {
      const since = await lastActivityId();
      const cancel = () => c().rpc("cancel_swap", { p_actor: member.Sam, p_request: samsRequest });
      expect((await cancel()).error).toBeNull();
      expect(await request(samsRequest)).toMatchObject({
        status: "cancelled",
        cancel_reason: "sender_cancelled",
        resolved_by: member.Sam,
      });
      expect((await accept("Dev", samsRequest)).data).toEqual({ status: "cancelled", reason: "sender_cancelled" });
      expect((await chore("Clean oven")).assignee_id).toBe(member.Sam);
      // Cancelling again does nothing.
      expect((await cancel()).error).toBeNull();
      expect(await activitySince(since)).toMatchObject([
        {
          kind: "swap_cancelled",
          actor_member_id: member.Sam,
          summary: "Sam cancelled the swap request: Clean oven for Wash towels",
        },
      ]);
    });

    it("only the recipient may accept or decline, and only the sender may cancel", async () => {
      for (const actor of ["Sam", "Olive"]) {
        expect((await accept(actor, samsRequest)).error?.message).toBe("not_recipient");
        const declined = await c().rpc("decline_swap", { p_actor: member[actor], p_request: samsRequest });
        expect(declined.error?.message).toBe("not_recipient");
      }
      for (const actor of ["Dev", "Olive"]) {
        const cancelled = await c().rpc("cancel_swap", { p_actor: member[actor], p_request: samsRequest });
        expect(cancelled.error?.message).toBe("not_sender");
      }
      expect((await request(samsRequest)).status).toBe("pending");
    });

    it("nobody can answer a request in someone else's Demo household", async () => {
      const stranger = await createTestAccount("Stan");
      const theirs = (await stranger.client.rpc("create_my_demo", { p_today: today })).data as string;
      const { data } = await stranger.client
        .from("members")
        .select("id")
        .eq("household_id", theirs)
        .eq("display_name", "Dev")
        .single();
      const asTheirDev = await stranger.client.rpc("accept_swap", { p_actor: data!.id, p_request: samsRequest });
      expect(asTheirDev.error?.message).toBe("request_not_found");
      const asOurDev = await stranger.client.rpc("accept_swap", { p_actor: member.Dev, p_request: samsRequest });
      expect(asOurDev.error?.message).toBe("not_allowed");
      expect((await request(samsRequest)).status).toBe("pending");
    });

    it("an Accept made with stale terms is refused with what changed, and nothing moves", async () => {
      // Arrange a change that bypassed the Chore functions, so nothing cancelled the request.
      const { error } = await adminClient().from("chores").update({ effort: 3 }).eq("id", choreId["Wash towels"]);
      expect(error).toBeNull();
      const since = await lastActivityId();
      expect((await accept("Dev", samsRequest)).data).toEqual({
        status: "stale",
        changed: { requested: { effort: { when_requested: 2, now: 3 } } },
      });
      expect((await chore("Clean oven")).assignee_id).toBe(member.Sam);
      expect((await chore("Wash towels")).assignee_id).toBe(member.Dev);
      expect(await activitySince(since)).toHaveLength(0);
    });

    it("a pending request from a past week can still be accepted", async () => {
      // Arrange two Chores in last week (add_chore only allows This week and Next week).
      const lastWeek = addDays(demoMonday, -7);
      const { data, error } = await adminClient()
        .from("chores")
        .insert([
          { household_id: household, name: "Oil hinges", due_date: addDays(lastWeek, 2), effort: 1, assignee_id: member.Olive },
          { household_id: household, name: "Beat rug", due_date: addDays(lastWeek, 4), effort: 2, assignee_id: member.Dev },
        ])
        .select("id, name");
      expect(error).toBeNull();
      for (const ch of data!) choreId[ch.name] = ch.id;
      const id = await sent("Olive", "Oil hinges", "Beat rug");
      expect((await accept("Dev", id)).data).toEqual({
        status: "accepted",
        totals: { sender: { before: 1, after: 2 }, recipient: { before: 2, after: 1 } },
      });
      expect((await chore("Oil hinges")).assignee_id).toBe(member.Dev);
      expect((await chore("Beat rug")).assignee_id).toBe(member.Olive);
    });
  });

  describe("automatic cancellation", () => {
    beforeEach(reset);

    async function edit(actor: string, name: string, changes: Record<string, unknown>) {
      const { data: ch } = await c().from("chores").select("*").eq("id", choreId[name]).single();
      const { error } = await c().rpc("edit_chore", {
        p_actor: member[actor],
        p_today: today,
        p_chore: ch!.id,
        p_name: ch!.name,
        p_due_date: ch!.due_date,
        p_effort: ch!.effort,
        p_room: ch!.room,
        p_notes: ch!.notes,
        ...changes,
      });
      expect(error).toBeNull();
    }

    it("an Effort change cancels the request, saying what changed, logged with the Member who changed it", async () => {
      const since = await lastActivityId();
      await edit("Olive", "Wash towels", { p_effort: 3 });
      expect(await request(samsRequest)).toMatchObject({
        status: "cancelled",
        cancel_reason: "chore_edited",
        changed_fields: { requested: { effort: { when_requested: 2, now: 3 } } },
        resolved_by: member.Olive,
      });
      expect(await activitySince(since)).toMatchObject([
        { kind: "chore_edited", actor_member_id: member.Olive },
        {
          kind: "swap_cancelled",
          actor_member_id: member.Olive,
          actor_account_id: owner.id,
          request_id: samsRequest,
          summary: "Sam's swap was cancelled because Olive edited Wash towels: Clean oven for Wash towels",
        },
      ]);
      // An Accept after that: the cancellation stands, nothing moves.
      expect((await accept("Dev", samsRequest)).data).toEqual({ status: "cancelled", reason: "chore_edited" });
      expect((await chore("Wash towels")).assignee_id).toBe(member.Dev);
    });

    it("a name or due date change cancels it too, with when requested / now", async () => {
      const oven = await chore("Clean oven");
      await edit("Sam", "Clean oven", { p_name: "Clean the oven", p_due_date: addDays(oven.due_date, -1) });
      expect(await request(samsRequest)).toMatchObject({
        status: "cancelled",
        cancel_reason: "chore_edited",
        changed_fields: {
          offered: {
            name: { when_requested: "Clean oven", now: "Clean the oven" },
            due_date: { when_requested: oven.due_date, now: addDays(oven.due_date, -1) },
          },
        },
      });
    });

    it("a change to only the Room or notes leaves the request open", async () => {
      await edit("Dev", "Wash towels", { p_room: "Bathroom", p_notes: "hot wash" });
      expect((await request(samsRequest)).status).toBe("pending");
    });

    it("completing cancels it, and undoing never brings it back", async () => {
      const since = await lastActivityId();
      const done = (value: boolean) =>
        c().rpc("set_done", { p_actor: member.Dev, p_chore: choreId["Wash towels"], p_done: value });
      expect((await done(true)).error).toBeNull();
      expect(await request(samsRequest)).toMatchObject({ status: "cancelled", cancel_reason: "chore_completed" });
      expect((await done(false)).error).toBeNull();
      expect((await request(samsRequest)).status).toBe("cancelled");
      expect(await replyCount("Dev")).toBe(0);
      expect((await activitySince(since)).map((a) => a.kind)).toEqual(["chore_done", "swap_cancelled", "chore_undone"]);
    });

    it("deleting cancels it", async () => {
      expect((await c().rpc("delete_chore", { p_actor: member.Priya, p_chore: choreId["Clean oven"] })).error).toBeNull();
      expect(await request(samsRequest)).toMatchObject({
        status: "cancelled",
        cancel_reason: "chore_deleted",
        resolved_by: member.Priya,
      });
    });
  });

  describe("demo script", () => {
    const rule = (ch: Chore): RuleChore => ({
      id: ch.id,
      name: ch.name,
      dueDate: ch.due_date,
      effort: ch.effort as Effort,
      assigneeId: ch.assignee_id,
      done: ch.done,
      deleted: ch.deleted_at !== null,
    });

    it("runs with the exact numbers, and Dev's reply count goes 1 → 2 → 1 → 0", async () => {
      // 1. Reset; as you, assign Clean fridge to Priya: 5 → 7.
      await reset();
      expect(await replyCount("Olive")).toBe(1);
      expect(await replyCount("Dev")).toBe(1);
      expect(await total("Priya")).toBe(5);
      const assigned = await c().rpc("assign_chore", {
        p_actor: member.Olive,
        p_chore: choreId["Clean fridge"],
        p_assignee: member.Priya,
      });
      expect(assigned.error).toBeNull();
      expect(await total("Priya")).toBe(7);

      // 2. You offer Clean bathroom for Dev's Vacuum; the preview shows you 7 → 6, Dev 7 → 8.
      const { data: all } = await c().from("chores").select("*").eq("household_id", household);
      const chores = (all as Chore[]).map(rule);
      const preview = swapPreview(
        chores,
        chores.find((ch) => ch.name === "Clean bathroom")!,
        chores.find((ch) => ch.name === "Vacuum")!,
      );
      expect(preview).toMatchObject({ sender: { before: 7, after: 6 }, recipient: { before: 7, after: 8 } });
      const yours = await sent("Olive", "Clean bathroom", "Vacuum");

      // 3. In tab B, Dev has 2 to reply to, accepts yours, and has 1 left.
      const tabB = await owner.newClient();
      expect(await replyCount("Dev")).toBe(2);
      expect((await accept("Dev", yours, tabB)).data).toEqual({
        status: "accepted",
        totals: { sender: { before: 7, after: 6 }, recipient: { before: 7, after: 8 } },
      });
      expect(await replyCount("Dev")).toBe(1);

      // 4–5. Assignees, totals and request status, as any client reads them.
      expect((await chore("Clean bathroom")).assignee_id).toBe(member.Dev);
      expect((await chore("Vacuum")).assignee_id).toBe(member.Olive);
      expect([await total("Olive"), await total("Dev")]).toEqual([6, 8]);
      expect((await request(yours)).status).toBe("accepted");

      // 6. Dev completes Wash towels: Sam's request is cancelled, 0 left.
      const completed = await tabB.rpc("set_done", {
        p_actor: member.Dev,
        p_chore: choreId["Wash towels"],
        p_done: true,
      });
      expect(completed.error).toBeNull();
      expect(await request(samsRequest)).toMatchObject({ status: "cancelled", cancel_reason: "chore_completed" });
      expect(await replyCount("Dev")).toBe(0);

      // 7. Reset; you repeat step 2; Dev declines; nothing moves.
      await reset();
      const again = await sent("Olive", "Clean bathroom", "Vacuum");
      expect((await tabB.rpc("decline_swap", { p_actor: member.Dev, p_request: again })).error).toBeNull();
      expect((await chore("Clean bathroom")).assignee_id).toBe(member.Olive);
      expect((await chore("Vacuum")).assignee_id).toBe(member.Dev);
      expect([await total("Olive"), await total("Dev")]).toEqual([7, 7]);
    });
  });
});
