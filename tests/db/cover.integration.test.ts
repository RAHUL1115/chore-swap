/**
 * Seam 2: Cover requests (spec 4, S4-T7), through supabase-js as signed-in
 * test Accounts in a real three-Member Household. A Cover request asks one
 * active Member to take over one unfinished Chore with nothing in return. It
 * shares the one-pending-request rule with Swap requests, and only one valid
 * outcome survives a race with a swap, a completion or an edit.
 * Decisions: docs/specs/01-database-design.md ("Spec 4 decisions: Cover requests").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { coverPreview, type Effort, type RuleChore } from "@/lib/rules";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

const today = serverToday();
const createdHouseholds: string[] = [];

interface Request {
  id: string;
  kind: string;
  sender_id: string;
  recipient_id: string;
  offered_chore_id: string;
  requested_chore_id: string | null;
  offered_snapshot: Record<string, unknown>;
  requested_snapshot: Record<string, unknown> | null;
  note: string | null;
  status: string;
  cancel_reason: string | null;
  changed_fields: Record<string, unknown> | null;
  totals: { sender: { before: number; after: number }; recipient: { before: number; after: number } } | null;
  resolved_by: string | null;
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

describe("Cover requests", () => {
  let rahul: TestAccount;
  let maya: TestAccount;
  let sam: TestAccount;
  let flat: string;
  const m: Record<"rahul" | "maya" | "sam", string> = { rahul: "", maya: "", sam: "" };

  async function memberId(account: TestAccount): Promise<string> {
    const { data, error } = await adminClient()
      .from("members")
      .select("id")
      .eq("household_id", flat)
      .eq("account_id", account.id)
      .single();
    expect(error).toBeNull();
    return data!.id;
  }

  async function addChore(
    client: SupabaseClient,
    actor: string,
    name: string,
    effort: Effort,
    assignee: string | null,
  ): Promise<string> {
    const { data, error } = await client.rpc("add_chore", {
      p_actor: actor,
      p_today: today,
      p_name: name,
      p_due_date: today,
      p_effort: effort,
      p_assignee: assignee,
    });
    expect(error).toBeNull();
    return data as string;
  }

  async function requestCover(client: SupabaseClient, actor: string, chore: string, recipient: string, note?: string) {
    return client.rpc("request_cover", { p_actor: actor, p_chore: chore, p_recipient: recipient, p_note: note });
  }

  async function sendCover(client: SupabaseClient, actor: string, chore: string, recipient: string, note?: string) {
    const { data, error } = await requestCover(client, actor, chore, recipient, note);
    expect(error).toBeNull();
    return data as string;
  }

  async function request(id: string): Promise<Request> {
    const { data, error } = await rahul.client.from("swap_requests").select("*").eq("id", id).single();
    expect(error).toBeNull();
    return data as Request;
  }

  async function assigneeOf(chore: string): Promise<string | null> {
    const { data } = await rahul.client.from("chores").select("assignee_id").eq("id", chore).single();
    return data!.assignee_id;
  }

  async function lastActivityId(): Promise<number> {
    const { data } = await rahul.client
      .from("activity")
      .select("id")
      .eq("household_id", flat)
      .order("id", { ascending: false })
      .limit(1)
      .single();
    return (data?.id as number) ?? 0;
  }

  async function activitySince(id: number) {
    const { data, error } = await rahul.client
      .from("activity")
      .select("kind, summary, actor_member_id, chore_id, request_id")
      .eq("household_id", flat)
      .gt("id", id)
      .order("id");
    expect(error).toBeNull();
    return data!;
  }

  /** The newest notification id in the Household so far (any Account's), read with the secret key. */
  async function lastNotificationId(): Promise<number> {
    const { data } = await adminClient()
      .from("notifications")
      .select("id")
      .eq("household_id", flat)
      .order("id", { ascending: false })
      .limit(1);
    return (data?.[0]?.id as number) ?? 0;
  }

  async function notificationsFor(account: TestAccount, since: number) {
    const { data, error } = await account.client
      .from("notifications")
      .select("kind, summary, data")
      .eq("household_id", flat)
      .gt("id", since)
      .order("id");
    expect(error).toBeNull();
    return data!;
  }

  /** Every Chore in the Household, for the shared rules' preview. */
  async function ruleChores(): Promise<RuleChore[]> {
    const { data } = await rahul.client
      .from("chores")
      .select("id, name, due_date, effort, assignee_id, done, deleted_at")
      .eq("household_id", flat);
    return data!.map((c) => ({
      id: c.id,
      name: c.name,
      dueDate: c.due_date,
      effort: c.effort as Effort,
      assigneeId: c.assignee_id,
      done: c.done,
      deleted: c.deleted_at !== null,
    }));
  }

  beforeAll(async () => {
    rahul = await createTestAccount("Rahul");
    maya = await createTestAccount("Maya");
    sam = await createTestAccount("Sam");
    const { data, error } = await rahul.client.rpc("create_household", { p_name: "Cover flat" });
    expect(error).toBeNull();
    flat = data as string;
    createdHouseholds.push(flat);
    m.rahul = await memberId(rahul);
    for (const joiner of [maya, sam]) {
      const made = await rahul.client.rpc("create_invite", { p_actor: m.rahul, p_email: joiner.email });
      expect(made.error).toBeNull();
      const joined = await joiner.client.rpc("accept_invite", { p_token: (made.data as { token: string }).token });
      expect(joined.error).toBeNull();
    }
    m.maya = await memberId(maya);
    m.sam = await memberId(sam);
  });

  // Each test starts with no pending requests so earlier ones can't block it.
  beforeEach(async () => {
    const { error } = await adminClient()
      .from("chores")
      .update({ deleted_at: new Date().toISOString() })
      .eq("household_id", flat)
      .is("deleted_at", null);
    expect(error).toBeNull();
    await adminClient()
      .from("swap_requests")
      .update({ status: "cancelled", cancel_reason: "sender_cancelled", resolved_at: new Date().toISOString() })
      .eq("household_id", flat)
      .eq("status", "pending");
  });

  afterAll(async () => {
    if (createdHouseholds.length) {
      const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
      expect(error).toBeNull();
    }
    await deleteTestAccounts();
  });

  describe("sending", () => {
    it("records a pending Cover request for one Chore, with its terms, an Activity log entry and a notice for the recipient", async () => {
      const bins = await addChore(rahul.client, m.rahul, "Take out bins", 2, m.rahul);
      const before = await lastActivityId();
      const since = await lastNotificationId();

      const id = await sendCover(rahul.client, m.rahul, bins, m.maya, "  Away Friday  ");

      expect(await request(id)).toMatchObject({
        kind: "cover",
        sender_id: m.rahul,
        recipient_id: m.maya,
        offered_chore_id: bins,
        requested_chore_id: null,
        requested_snapshot: null,
        offered_snapshot: { name: "Take out bins", due_date: today, effort: 2, assignee_id: m.rahul },
        note: "Away Friday",
        status: "pending",
      });
      expect(await activitySince(before)).toEqual([
        {
          kind: "cover_requested",
          summary: "Rahul asked Maya to cover Take out bins",
          actor_member_id: m.rahul,
          chore_id: bins,
          request_id: id,
        },
      ]);
      expect(await notificationsFor(maya, since)).toEqual([
        { kind: "cover_requested", summary: "Rahul asked Maya to cover Take out bins", data: { request_id: id } },
      ]);
      expect(await notificationsFor(sam, since)).toEqual([]);
      expect(await assigneeOf(bins)).toBe(m.rahul);
    });

    it("lets only the Assignee ask, for unfinished work, of another active Member", async () => {
      const mine = await addChore(rahul.client, m.rahul, "Mop", 1, m.rahul);
      const hers = await addChore(maya.client, m.maya, "Dust", 1, m.maya);
      const loose = await addChore(rahul.client, m.rahul, "Loose", 1, null);

      expectRpcError(await requestCover(rahul.client, m.rahul, hers, m.sam), "not_assignee");
      expectRpcError(await requestCover(rahul.client, m.rahul, loose, m.sam), "not_assignee");
      expectRpcError(await requestCover(rahul.client, m.rahul, mine, m.rahul), "same_member");
      expectRpcError(await requestCover(rahul.client, m.rahul, mine, "00000000-0000-0000-0000-000000000000"), "invalid_recipient");
      expectRpcError(await requestCover(rahul.client, m.rahul, mine, m.maya, "x".repeat(201)), "invalid_note");
      // Acting as someone else is refused outright.
      expectRpcError(await requestCover(rahul.client, m.maya, hers, m.sam), "not_allowed");

      const { error } = await rahul.client.rpc("set_done", { p_actor: m.rahul, p_chore: mine, p_done: true });
      expect(error).toBeNull();
      expectRpcError(await requestCover(rahul.client, m.rahul, mine, m.maya), "chore_done");
    });

    it("refuses a Former Member as the recipient", async () => {
      const mine = await addChore(rahul.client, m.rahul, "Hoover", 1, m.rahul);
      await adminClient().from("members").update({ left_at: new Date().toISOString(), left_reason: "left" }).eq("id", m.sam);
      try {
        expectRpcError(await requestCover(rahul.client, m.rahul, mine, m.sam), "invalid_recipient");
      } finally {
        await adminClient().from("members").update({ left_at: null, left_reason: null }).eq("id", m.sam);
      }
    });

    it("shares the one-pending-request rule with Swap requests, both ways", async () => {
      const mine = await addChore(rahul.client, m.rahul, "Laundry", 2, m.rahul);
      const hers = await addChore(maya.client, m.maya, "Dishes", 1, m.maya);

      await sendCover(rahul.client, m.rahul, mine, m.sam);
      expectRpcError(await requestCover(rahul.client, m.rahul, mine, m.maya), "chore_in_pending_request");
      const swap = await rahul.client.rpc("request_swap", {
        p_actor: m.rahul,
        p_offered_chore: mine,
        p_requested_chore: hers,
      });
      expectRpcError(swap, "chore_in_pending_request");

      // A Chore asked for in a swap can't be passed on for cover either.
      const swapId = await maya.client.rpc("request_swap", {
        p_actor: m.maya,
        p_offered_chore: hers,
        p_requested_chore: await addChore(sam.client, m.sam, "Windows", 1, m.sam),
      });
      expect(swapId.error).toBeNull();
      expectRpcError(await requestCover(maya.client, m.maya, hers, m.rahul), "chore_in_pending_request");
    });
  });

  describe("answering", () => {
    it("on acceptance changes just that Chore's Assignee, with both Weekly totals as previewed", async () => {
      const bins = await addChore(rahul.client, m.rahul, "Bins", 3, m.rahul);
      await addChore(rahul.client, m.rahul, "Plants", 1, m.rahul);
      await addChore(maya.client, m.maya, "Cook", 2, m.maya);
      const id = await sendCover(rahul.client, m.rahul, bins, m.maya);

      const chores = await ruleChores();
      const preview = coverPreview(chores, chores.find((c) => c.id === bins)!, m.maya);
      expect(preview).toEqual({
        sender: { memberId: m.rahul, before: 4, after: 1 },
        recipient: { memberId: m.maya, before: 2, after: 5 },
      });

      const before = await lastActivityId();
      const since = await lastNotificationId();
      const { data, error } = await maya.client.rpc("accept_cover", { p_actor: m.maya, p_request: id });
      expect(error).toBeNull();
      const totals = { sender: { before: 4, after: 1 }, recipient: { before: 2, after: 5 } };
      expect(data).toEqual({ status: "accepted", totals });

      expect(await assigneeOf(bins)).toBe(m.maya);
      expect(await request(id)).toMatchObject({ status: "accepted", totals, resolved_by: m.maya });
      expect(await activitySince(before)).toEqual([
        {
          kind: "cover_accepted",
          summary: "Maya accepted Rahul's cover request: Bins",
          actor_member_id: m.maya,
          chore_id: bins,
          request_id: id,
        },
      ]);
      expect(await notificationsFor(rahul, since)).toEqual([
        { kind: "cover_accepted", summary: "Maya accepted Rahul's cover request: Bins", data: { request_id: id } },
      ]);

      // A repeat writes nothing.
      const again = await maya.client.rpc("accept_cover", { p_actor: m.maya, p_request: id });
      expect(again.data).toEqual({ status: "already_accepted", totals });
      expect(await activitySince(before)).toHaveLength(1);
    });

    it("lets only the recipient accept or decline and only the sender withdraw", async () => {
      const bins = await addChore(rahul.client, m.rahul, "Bins", 1, m.rahul);
      const id = await sendCover(rahul.client, m.rahul, bins, m.maya);

      expectRpcError(await sam.client.rpc("accept_cover", { p_actor: m.sam, p_request: id }), "not_recipient");
      expectRpcError(await rahul.client.rpc("accept_cover", { p_actor: m.rahul, p_request: id }), "not_recipient");
      expectRpcError(await sam.client.rpc("decline_cover", { p_actor: m.sam, p_request: id }), "not_recipient");
      expectRpcError(await maya.client.rpc("cancel_cover", { p_actor: m.maya, p_request: id }), "not_sender");
      // Swap functions don't answer Cover requests.
      expectRpcError(await maya.client.rpc("accept_swap", { p_actor: m.maya, p_request: id }), "request_not_found");
      expect((await request(id)).status).toBe("pending");
      expect(await assigneeOf(bins)).toBe(m.rahul);
    });

    it("declines with nothing moved, and tells the sender", async () => {
      const bins = await addChore(rahul.client, m.rahul, "Bins", 1, m.rahul);
      const id = await sendCover(rahul.client, m.rahul, bins, m.maya);
      const before = await lastActivityId();
      const since = await lastNotificationId();

      expect((await maya.client.rpc("decline_cover", { p_actor: m.maya, p_request: id })).error).toBeNull();

      expect(await request(id)).toMatchObject({ status: "declined", resolved_by: m.maya });
      expect(await assigneeOf(bins)).toBe(m.rahul);
      expect((await activitySince(before)).map((a) => [a.kind, a.summary])).toEqual([
        ["cover_declined", "Maya declined Rahul's cover request: Bins"],
      ]);
      expect((await notificationsFor(rahul, since)).map((n) => n.kind)).toEqual(["cover_declined"]);
      // Accepting afterwards reports the earlier outcome.
      const late = await maya.client.rpc("accept_cover", { p_actor: m.maya, p_request: id });
      expect(late.data).toEqual({ status: "declined", reason: null });
    });

    it("lets the sender withdraw, and tells the recipient", async () => {
      const bins = await addChore(rahul.client, m.rahul, "Bins", 1, m.rahul);
      const id = await sendCover(rahul.client, m.rahul, bins, m.maya);
      const before = await lastActivityId();
      const since = await lastNotificationId();

      expect((await rahul.client.rpc("cancel_cover", { p_actor: m.rahul, p_request: id })).error).toBeNull();

      expect(await request(id)).toMatchObject({ status: "cancelled", cancel_reason: "sender_cancelled" });
      expect((await activitySince(before)).map((a) => [a.kind, a.summary])).toEqual([
        ["cover_cancelled", "Rahul cancelled the cover request: Bins"],
      ]);
      expect((await notificationsFor(maya, since)).map((n) => n.kind)).toEqual(["cover_cancelled"]);
      // The Chore is free for a new request.
      await sendCover(rahul.client, m.rahul, bins, m.sam);
    });
  });

  describe("changes while pending", () => {
    it("cancels on completion, deletion or a change to name, due date or Effort; Room and notes keep it", async () => {
      const bins = await addChore(rahul.client, m.rahul, "Bins", 2, m.rahul);
      const id = await sendCover(rahul.client, m.rahul, bins, m.maya);

      const edit = (fields: { name?: string; effort?: number; room?: string; notes?: string }) =>
        sam.client.rpc("edit_chore", {
          p_actor: m.sam,
          p_today: today,
          p_chore: bins,
          p_name: fields.name ?? "Bins",
          p_due_date: today,
          p_effort: fields.effort ?? 2,
          p_room: fields.room ?? null,
          p_notes: fields.notes ?? null,
        });

      expect((await edit({ room: "Kitchen", notes: "Blue bin" })).error).toBeNull();
      expect((await request(id)).status).toBe("pending");

      const before = await lastActivityId();
      const since = await lastNotificationId();
      expect((await edit({ effort: 3, room: "Kitchen", notes: "Blue bin" })).error).toBeNull();
      expect(await request(id)).toMatchObject({
        status: "cancelled",
        cancel_reason: "chore_edited",
        resolved_by: m.sam,
        changed_fields: { offered: { effort: { when_requested: 2, now: 3 } } },
      });
      expect((await activitySince(before)).map((a) => [a.kind, a.summary])).toEqual([
        ["chore_edited", expect.any(String)],
        ["cover_cancelled", "Rahul's cover request was cancelled because Sam edited Bins: Bins"],
      ]);
      expect((await notificationsFor(rahul, since)).map((n) => n.kind)).toEqual(["cover_cancelled"]);
      expect((await notificationsFor(maya, since)).map((n) => n.kind)).toEqual(["cover_cancelled"]);
      expect(await notificationsFor(sam, since)).toEqual([]);

      const second = await sendCover(rahul.client, m.rahul, bins, m.maya);
      expect((await rahul.client.rpc("set_done", { p_actor: m.rahul, p_chore: bins, p_done: true })).error).toBeNull();
      expect(await request(second)).toMatchObject({ status: "cancelled", cancel_reason: "chore_completed" });

      const mop = await addChore(rahul.client, m.rahul, "Mop", 1, m.rahul);
      const third = await sendCover(rahul.client, m.rahul, mop, m.maya);
      expect((await sam.client.rpc("delete_chore", { p_actor: m.sam, p_chore: mop })).error).toBeNull();
      expect(await request(third)).toMatchObject({ status: "cancelled", cancel_reason: "chore_deleted" });
    });

    it("refuses a stale acceptance and moves nothing", async () => {
      const bins = await addChore(rahul.client, m.rahul, "Bins", 2, m.rahul);
      const id = await sendCover(rahul.client, m.rahul, bins, m.maya);
      // Something changed the terms without the usual hook (e.g. a later
      // departure): the recipient's acceptance sees it and moves nothing.
      await adminClient().from("chores").update({ effort: 1 }).eq("id", bins);

      const { data, error } = await maya.client.rpc("accept_cover", { p_actor: m.maya, p_request: id });
      expect(error).toBeNull();
      expect(data).toEqual({ status: "stale", changed: { offered: { effort: { when_requested: 2, now: 1 } } } });
      expect(await assigneeOf(bins)).toBe(m.rahul);
      expect((await request(id)).status).toBe("pending");
    });
  });

  describe("races: only one valid outcome survives", () => {
    it("acceptance against completion", async () => {
      for (let round = 0; round < 3; round++) {
        const bins = await addChore(rahul.client, m.rahul, `Bins ${round}`, 2, m.rahul);
        const id = await sendCover(rahul.client, m.rahul, bins, m.maya);
        const [accepted, completed] = await Promise.all([
          maya.client.rpc("accept_cover", { p_actor: m.maya, p_request: id }),
          rahul.client.rpc("set_done", { p_actor: m.rahul, p_chore: bins, p_done: true }),
        ]);
        expect(accepted.error).toBeNull();
        const { data: chore } = await rahul.client.from("chores").select("assignee_id, done").eq("id", bins).single();
        const r = await request(id);
        if ((accepted.data as { status: string }).status === "accepted") {
          // Covered first: Rahul could no longer complete it.
          expect(completed.error?.message).toBe("not_assignee");
          expect(chore).toEqual({ assignee_id: m.maya, done: false });
          expect(r.status).toBe("accepted");
        } else {
          expect(completed.error).toBeNull();
          expect(accepted.data).toEqual({ status: "cancelled", reason: "chore_completed" });
          expect(chore).toEqual({ assignee_id: m.rahul, done: true });
          expect(r).toMatchObject({ status: "cancelled", cancel_reason: "chore_completed" });
        }
      }
    });

    it("acceptance against an edit of its terms", async () => {
      for (let round = 0; round < 3; round++) {
        const bins = await addChore(rahul.client, m.rahul, `Sweep ${round}`, 2, m.rahul);
        const id = await sendCover(rahul.client, m.rahul, bins, m.maya);
        const [accepted, edited] = await Promise.all([
          maya.client.rpc("accept_cover", { p_actor: m.maya, p_request: id }),
          sam.client.rpc("edit_chore", {
            p_actor: m.sam,
            p_today: today,
            p_chore: bins,
            p_name: `Sweep ${round}`,
            p_due_date: today,
            p_effort: 3,
            p_room: null,
            p_notes: null,
          }),
        ]);
        expect(accepted.error).toBeNull();
        expect(edited.error).toBeNull();
        const r = await request(id);
        const assignee = await assigneeOf(bins);
        if ((accepted.data as { status: string }).status === "accepted") {
          expect(r.status).toBe("accepted");
          expect(assignee).toBe(m.maya);
        } else {
          expect(accepted.data).toEqual({ status: "cancelled", reason: "chore_edited" });
          expect(r).toMatchObject({ status: "cancelled", cancel_reason: "chore_edited" });
          expect(assignee).toBe(m.rahul);
        }
      }
    });

    it("a cover request against a swap request for the same Chore", async () => {
      for (let round = 0; round < 3; round++) {
        const bins = await addChore(rahul.client, m.rahul, `Iron ${round}`, 2, m.rahul);
        const hers = await addChore(maya.client, m.maya, `Fold ${round}`, 1, m.maya);
        const [cover, swap] = await Promise.all([
          requestCover(rahul.client, m.rahul, bins, m.sam),
          rahul.client.rpc("request_swap", { p_actor: m.rahul, p_offered_chore: bins, p_requested_chore: hers }),
        ]);
        const winners = [cover, swap].filter((r) => r.error === null);
        expect(winners).toHaveLength(1);
        const loser = [cover, swap].find((r) => r.error !== null)!;
        expect(loser.error!.message).toBe("chore_in_pending_request");
        const { count } = await rahul.client
          .from("swap_requests")
          .select("id", { count: "exact", head: true })
          .eq("offered_chore_id", bins)
          .eq("status", "pending");
        expect(count).toBe(1);
      }
    });

    it("acceptance against the sender's withdrawal", async () => {
      for (let round = 0; round < 3; round++) {
        const bins = await addChore(rahul.client, m.rahul, `Wipe ${round}`, 1, m.rahul);
        const id = await sendCover(rahul.client, m.rahul, bins, m.maya);
        const [accepted, cancelled] = await Promise.all([
          maya.client.rpc("accept_cover", { p_actor: m.maya, p_request: id }),
          rahul.client.rpc("cancel_cover", { p_actor: m.rahul, p_request: id }),
        ]);
        expect(accepted.error).toBeNull();
        expect(cancelled.error).toBeNull();
        const r = await request(id);
        const assignee = await assigneeOf(bins);
        if (r.status === "accepted") expect(assignee).toBe(m.maya);
        else {
          expect(r.status).toBe("cancelled");
          expect(assignee).toBe(m.rahul);
        }
      }
    });
  });
});
