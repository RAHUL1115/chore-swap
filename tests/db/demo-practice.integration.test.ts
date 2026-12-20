/**
 * S5-T11 (#52): Demo practice for Spec 5, through supabase-js as the signed-in
 * Demo owner acting as the Demo members.
 *
 * - The Demo explores every Pro feature, with Spec 5 sample data: a custom
 *   Schedule, a weekly goal, a badge and three months of report data.
 * - Checkout practice (success, cancellation, failure, and coming back to a
 *   pending one) happens entirely in the database: no order, no payment
 *   attempt, no entitlement and no gateway.
 * - reset_demo restores the Spec 5 sample data, and doing it twice gives the
 *   same Demo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { beginCheckout, refreshPurchase } from "@/lib/pro/checkout";
import { addDays, demoWeekStart } from "@/lib/rules";
import { memberNets, pairBalances } from "@/lib/rules/money";
import { enabledGateway } from "../helpers/fake-gateway";
import { grantPro } from "../helpers/pro";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

const YOU = "Olive";

interface Member {
  id: string;
  display_name: string;
  demo_slot: string | null;
}

/** First day of the month `back` months before `today`'s. */
function monthStart(today: string, back = 0): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - back);
  return d.toISOString().slice(0, 10);
}

async function members(client: SupabaseClient, householdId: string) {
  const { data, error } = await client.from("members").select("id, display_name, demo_slot").eq("household_id", householdId);
  expect(error).toBeNull();
  const list = data as Member[];
  return {
    list,
    idOf: (name: string) => list.find((m) => m.display_name === name)!.id,
    nameOf: (id: string) => list.find((m) => m.id === id)?.display_name,
  };
}

/** Rows the Demo must never get: real orders, attempts and entitlements (read with the secret key). */
async function realPurchaseRows(householdId: string) {
  const admin = adminClient();
  const [orders, attempts, entitlements] = await Promise.all([
    admin.from("pro_orders").select("id").eq("household_id", householdId),
    admin.from("pro_payment_attempts").select("id").eq("household_id", householdId),
    admin.from("household_entitlements").select("household_id").eq("household_id", householdId),
  ]);
  for (const r of [orders, attempts, entitlements]) expect(r.error).toBeNull();
  return { orders: orders.data!.length, attempts: attempts.data!.length, entitlements: entitlements.data!.length };
}

/** Everything a reset should restore, stripped of ids and times, for comparing two resets. */
async function spec5Snapshot(client: SupabaseClient, householdId: string, today: string) {
  const m = await members(client, householdId);
  const [schedules, rotations, goals, expenses, badges, report, practice] = await Promise.all([
    client.from("schedules").select("*").eq("household_id", householdId).order("name"),
    client.from("schedule_rotations").select("schedule_id, member_id, position").eq("household_id", householdId),
    client.from("household_goals").select("week_start, target_percent, reward, active, set_by, celebrated_at").eq("household_id", householdId),
    client.from("expenses").select("description, payer_id, total_minor, category, spent_on, reversed_at").eq("household_id", householdId).order("description"),
    adminClient().from("badges").select("member_id, kind, revoked_at, seen_at").eq("household_id", householdId),
    client.rpc("spending_report", { p_household: householdId, p_from: monthStart(today, 2), p_to: monthStart(today) }),
    client.rpc("demo_checkout_status", { p_household: householdId }),
  ]);
  for (const r of [schedules, rotations, goals, expenses, badges, report, practice]) expect(r.error).toBeNull();
  return {
    schedules: schedules.data!.map((s) => [s.name, s.weekdays, s.interval_weeks, s.is_general, s.starts_on, s.paused_at, s.stopped_at]),
    groups: schedules.data!.map((s) =>
      rotations.data!
        .filter((r) => r.schedule_id === s.id)
        .sort((a, b) => a.position - b.position)
        .map((r) => m.nameOf(r.member_id)),
    ),
    goals: goals.data!.map((g) => ({ ...g, set_by: m.nameOf(g.set_by) })),
    expenses: expenses.data!.map((e) => ({ ...e, payer_id: m.nameOf(e.payer_id) })),
    badges: badges.data!.map((b) => [m.nameOf(b.member_id), b.kind, b.revoked_at, b.seen_at !== null]),
    report: report.data,
    practice: (practice.data as { practice: unknown }).practice,
  };
}

describe("Demo practice for Spec 5", () => {
  let owner: TestAccount;
  let other: TestAccount;
  let demo: string;
  let real: string;
  let today: string;

  beforeAll(async () => {
    owner = await createTestAccount(YOU);
    other = await createTestAccount("Oscar");
    today = serverToday();
    const created = await owner.client.rpc("create_my_demo", { p_today: today });
    expect(created.error).toBeNull();
    demo = created.data as string;
    const household = await other.client.rpc("create_household", { p_name: "Real flat" });
    expect(household.error).toBeNull();
    real = household.data as string;
  });

  afterAll(async () => {
    await deleteTestAccounts();
  });

  describe("sample data", () => {
    it("explores every Pro feature without any real entitlement", async () => {
      const { data, error } = await owner.client.rpc("household_pro_status", { p_household: demo });
      expect(error).toBeNull();
      expect(data).toMatchObject({ pro: true, granted_at: null, checkout: "demo" });
      expect(await realPurchaseRows(demo)).toEqual({ orders: 0, attempts: 0, entitlements: 0 });
    });

    it("has a custom Schedule: Change bed sheets every 2 weeks on Tue and Fri, You then Priya, starting after the Demo week", async () => {
      const m = await members(owner.client, demo);
      const snapshot = await spec5Snapshot(owner.client, demo, today);
      const monday = demoWeekStart(today);
      expect(snapshot.schedules).toEqual([
        ["Change bed sheets", [2, 5], 2, false, addDays(monday, 15), null, null],
        ["Take out recycling", [1], 1, true, addDays(monday, -14), null, null],
      ]);
      expect(snapshot.groups[0]).toEqual([YOU, "Priya"]);
      // Nothing of it is on the board yet, so the Demo week's totals are untouched; the preview shows what comes.
      const { data: chores } = await owner.client.from("chores").select("name").eq("household_id", demo).eq("name", "Change bed sheets");
      expect(chores).toEqual([]);
      const schedule = (await owner.client.from("schedules").select("id").eq("household_id", demo).eq("name", "Change bed sheets").single()).data!;
      const previews = await owner.client.rpc("schedule_previews", { p_household: demo, p_today: today, p_count: 2 });
      expect(previews.error).toBeNull();
      const upcoming = (previews.data as Record<string, { date: string; member_id: string }[]>)[schedule.id];
      expect(upcoming.map((p) => [p.date, m.nameOf(p.member_id)])).toEqual([
        [addDays(monday, 15), YOU],
        [addDays(monday, 18), "Priya"],
      ]);
    });

    it("has this Demo week's goal: 80% with the reward Choose movie night, set by Priya and not yet reached", async () => {
      const snapshot = await spec5Snapshot(owner.client, demo, today);
      expect(snapshot.goals).toEqual([
        { week_start: demoWeekStart(today), target_percent: 80, reward: "Choose movie night", active: true, set_by: "Priya", celebrated_at: null },
      ]);
      const progress = await owner.client.rpc("weekly_goal_progress", { p_household: demo, p_week_start: demoWeekStart(today) });
      expect(progress.error).toBeNull();
      // 6 of the 28 planned Effort is done.
      expect(progress.data).toMatchObject({ done: 6, total: 28, target_percent: 80, reached: false });
    });

    it("has Priya's badge for the recurring Take out recycling, already seen", async () => {
      const snapshot = await spec5Snapshot(owner.client, demo, today);
      expect(snapshot.badges).toEqual([["Priya", "recurring_done", null, true]]);
    });

    it("has three months of report data, and older expenses still edit without asking later joiners", async () => {
      const report = await owner.client.rpc("spending_report", {
        p_household: demo,
        p_from: monthStart(today, 2),
        p_to: monthStart(today),
      });
      expect(report.error).toBeNull();
      const months = (report.data as { months: { month: string; total: number }[] }).months;
      const byMonth = Object.fromEntries(months.map((x) => [x.month, Number(x.total)]));
      const key = (back: number) => monthStart(today, back).slice(0, 7);
      expect(byMonth[key(2)]).toBe(240000);
      expect(byMonth[key(1)]).toBeGreaterThanOrEqual(240000);
      const all = Object.values(byMonth).reduce((a, b) => a + b, 0);
      expect(all).toBe(240000 + 240000 + 240000 + 100000 + 35000);

      // The older ones net out pair by pair: balances are the Spec 4 ones.
      const m = await members(owner.client, demo);
      const ledger = await owner.client.from("ledger_entries").select("*").eq("household_id", demo);
      const balances = pairBalances(
        ledger.data!.map((l) => ({
          source: l.source,
          sourceId: l.source_id,
          debtorId: l.debtor_id,
          creditorId: l.creditor_id,
          amount: Number(l.amount_minor),
          occurredOn: l.occurred_on,
          disputed: l.disputed,
        })),
      );
      expect(balances.map((b) => [m.nameOf(b.debtorId), m.nameOf(b.creditorId), b.amount]).sort()).toEqual(
        [
          [YOU, "Priya", 35000],
          ["Dev", YOU, 25000],
          ["Sam", YOU, 13333],
          ["Dev", "Sam", 11667],
          ["Sam", "Priya", 60000],
        ].sort(),
      );
      expect(Object.values(memberNets(balances)).reduce((a, b) => a + b, 0)).toBe(0);

      const electricity = (await owner.client.from("expenses").select("id, version, spent_on").eq("household_id", demo).eq("description", "Electricity bill").single()).data!;
      expect(electricity.spent_on < monthStart(today, 1)).toBe(true);
      const edited = await owner.client.rpc("edit_expense", {
        p_actor: m.idOf("Dev"),
        p_expense: electricity.id,
        p_version: electricity.version,
        p_total: 130000,
        p_category: "utilities",
        p_description: "Electricity bill",
        p_spent_on: electricity.spent_on,
        p_today: today,
        p_split: "equal",
        p_participants: m.list.map((x) => x.id),
        p_amounts: null,
        p_reason: "Late fee",
      });
      expect(edited.error).toBeNull();
      const { data: proposals } = await owner.client.from("expense_proposals").select("id").eq("household_id", demo);
      expect(proposals).toEqual([]);
    });
  });

  describe("checkout practice", () => {
    async function start(actor: string, extra: Record<string, unknown> = {}) {
      const status = await owner.client.rpc("demo_checkout_status", { p_household: demo });
      expect(status.error).toBeNull();
      const preview = (status.data as { preview: { roster_version: string; shares: { member_id: string }[] } }).preview;
      return owner.client.rpc("start_demo_checkout", {
        p_actor: actor,
        p_roster_version: preview.roster_version,
        p_split: "equal",
        p_participants: preview.shares.map((s) => s.member_id),
        p_amounts: null,
        p_household_agreed: true,
        ...extra,
      });
    }
    const practice = async () =>
      ((await owner.client.rpc("demo_checkout_status", { p_household: demo })).data as { practice: Record<string, unknown> | null }).practice;
    /** Finishes the practice the page shows now (or a given one, from a stale tab). */
    const finish = async (actor: string, outcome: string, practiceId?: string) =>
      owner.client.rpc("finish_demo_checkout", {
        p_actor: actor,
        p_practice: practiceId ?? ((await practice())?.id as string),
        p_outcome: outcome,
        p_today: today,
      });

    it("previews ₹75 each for the four Demo members, You included", async () => {
      const m = await members(owner.client, demo);
      const { data } = await owner.client.rpc("demo_checkout_status", { p_household: demo });
      const preview = (data as { preview: { amount: number; currency: string; shares: { member_id: string; amount: number }[] } }).preview;
      expect(preview).toMatchObject({ amount: 30000, currency: "INR" });
      expect(preview.shares.map((s) => [m.nameOf(s.member_id), s.amount])).toEqual([
        [YOU, 7500],
        ["Dev", 7500],
        ["Priya", 7500],
        ["Sam", 7500],
      ]);
      expect((data as { practice: unknown }).practice).toBeNull();
    });

    it("needs the Household's agreement and a split of the whole ₹300 between everyone", async () => {
      const m = await members(owner.client, demo);
      expect((await start(m.idOf(YOU), { p_household_agreed: false })).error?.message).toBe("agreement_required");
      const nested = await start(m.idOf(YOU), {
        p_split: "exact",
        p_participants: m.list.map((x) => x.id),
        p_amounts: [[7500, 7500], [7500, 7500]],
      });
      expect(nested.error?.message).toBe("invalid_share");
      const short = await start(m.idOf(YOU), {
        p_split: "exact",
        p_participants: m.list.map((x) => x.id),
        p_amounts: [10000, 10000, 5000, 1000],
      });
      expect(short.error?.message).toBe("shares_mismatch");
      const missing = await start(m.idOf(YOU), {
        p_split: "exact",
        p_participants: [m.idOf(YOU), m.idOf("Dev")],
        p_amounts: [15000, 15000],
      });
      expect(missing.error?.message).toBe("invalid_participant");
      const stale = await start(m.idOf(YOU), { p_roster_version: "old" });
      expect(stale.error).toBeNull();
      expect(stale.data).toMatchObject({ status: "roster_changed" });
      expect(await practice()).toBeNull();
    });

    it("starts a pending practice checkout you can come back to, then cancels it", async () => {
      const m = await members(owner.client, demo);
      const started = await start(m.idOf(YOU));
      expect(started.error).toBeNull();
      expect(started.data).toMatchObject({ status: "created" });
      // Closing the browser and coming back: the same pending practice, not a second one.
      const again = await start(m.idOf(YOU));
      expect(again.data).toMatchObject({ status: "existing" });
      expect(await practice()).toMatchObject({ status: "pending", purchaser_id: m.idOf(YOU), amount: 30000, currency: "INR" });
      // Only the Member who started it finishes it.
      expect((await finish(m.idOf("Dev"), "success")).error?.message).toBe("not_purchaser");
      expect((await finish(m.idOf(YOU), "refund")).error?.message).toBe("invalid_outcome");

      const cancelled = await finish(m.idOf(YOU), "cancel");
      expect(cancelled.error).toBeNull();
      expect(cancelled.data).toMatchObject({ status: "cancelled" });
      // Repeating the click changes nothing.
      expect((await finish(m.idOf(YOU), "success")).data).toMatchObject({ status: "cancelled" });
      expect(await realPurchaseRows(demo)).toEqual({ orders: 0, attempts: 0, entitlements: 0 });
    });

    it("practises a failed payment, which can be tried again; a stale tab can't finish the new practice", async () => {
      const m = await members(owner.client, demo);
      const earlier = (await practice())!.id as string;
      expect((await start(m.idOf("Dev"))).data).toMatchObject({ status: "created" });
      const stale = await finish(m.idOf("Dev"), "success", earlier);
      expect(stale.error?.message).toBe("practice_changed");
      expect((await finish(m.idOf("Dev"), "success", randomUUID())).error?.message).toBe("practice_changed");
      const failed = await finish(m.idOf("Dev"), "fail");
      expect(failed.data).toMatchObject({ status: "failed" });
      const { data: expenses } = await owner.client.from("expenses").select("id").eq("household_id", demo).like("description", "Household Pro%");
      expect(expenses).toEqual([]);
    });

    it("practises a successful payment: one practice Shared expense in the Demo, paid by the purchaser, and no entitlement", async () => {
      const m = await members(owner.client, demo);
      const started = await start(m.idOf("Priya"), {
        p_split: "exact",
        p_participants: [m.idOf(YOU), m.idOf("Dev"), m.idOf("Priya"), m.idOf("Sam")],
        p_amounts: [10000, 5000, 10000, 5000],
      });
      expect(started.data).toMatchObject({ status: "created" });
      const done = await finish(m.idOf("Priya"), "success");
      expect(done.error).toBeNull();
      expect(done.data).toMatchObject({ status: "succeeded" });
      // A double click doesn't record it twice.
      expect((await finish(m.idOf("Priya"), "success")).data).toMatchObject({ status: "succeeded" });

      const { data: expenses } = await owner.client
        .from("expenses")
        .select("id, description, payer_id, total_minor, currency, category, pro_order_id, spent_on")
        .eq("household_id", demo)
        .like("description", "Household Pro%");
      expect(expenses).toHaveLength(1);
      expect(expenses![0]).toMatchObject({
        description: "Household Pro upgrade (practice)",
        payer_id: m.idOf("Priya"),
        total_minor: 30000,
        currency: "INR",
        category: "household",
        pro_order_id: null,
        // The Demo's own date (the browser's), as for its Chores.
        spent_on: today,
      });
      const { data: shares } = await owner.client.from("expense_shares").select("member_id, amount_minor").eq("expense_id", expenses![0].id).order("position");
      expect(shares!.map((s) => [m.nameOf(s.member_id), s.amount_minor])).toEqual([
        [YOU, 10000],
        ["Dev", 5000],
        ["Priya", 10000],
        ["Sam", 5000],
      ]);
      expect(await practice()).toMatchObject({ status: "succeeded", expense_id: expenses![0].id });

      // Done until the Demo is reset, like a real Household that already has Pro.
      expect((await start(m.idOf(YOU))).error?.message).toBe("practice_complete");
      expect(await realPurchaseRows(demo)).toEqual({ orders: 0, attempts: 0, entitlements: 0 });

      const { data: log } = await owner.client.from("activity").select("kind").eq("household_id", demo).like("kind", "demo_checkout_%").order("id");
      expect(log!.map((a) => a.kind)).toEqual([
        "demo_checkout_started",
        "demo_checkout_cancelled",
        "demo_checkout_started",
        "demo_checkout_failed",
        "demo_checkout_started",
        "demo_checkout_succeeded",
      ]);
    });

    it("never reaches the payment service: the real checkout path refuses the Demo before any request", async () => {
      const m = await members(owner.client, demo);
      const fetch = vi.fn(async () => {
        throw new Error("the Demo must not contact the gateway");
      });
      const deps = {
        db: adminClient(),
        gateway: enabledGateway(),
        newCheckout: true,
        transport: { fetch: fetch as unknown as typeof globalThis.fetch },
        sleep: async () => {},
      };
      const confirm = await owner.client.rpc("confirm_pro_purchase", {
        p_actor: m.idOf(YOU), p_roster_version: "x", p_split: "equal",
        p_participants: m.list.map((x) => x.id), p_amounts: null, p_household_agreed: true,
      });
      expect(confirm.error?.message).toBe("not_allowed");
      const begun = await beginCheckout(deps, { accountId: owner.id, actorId: m.idOf(YOU), orderId: randomUUID() });
      expect(begun.kind).not.toBe("redirect");
      expect(await refreshPurchase(deps, demo)).toEqual({ checked: 0, finalized: 0 });
      expect(fetch).not.toHaveBeenCalled();
      expect(await realPurchaseRows(demo)).toEqual({ orders: 0, attempts: 0, entitlements: 0 });
    });

    it("is the Demo's alone: a real Household, another Account and a direct write are refused", async () => {
      const realMember = (await other.client.from("members").select("id").eq("household_id", real).single()).data!;
      const status = await other.client.rpc("demo_checkout_status", { p_household: real });
      expect(status.error?.message).toBe("not_allowed");
      const startReal = await other.client.rpc("start_demo_checkout", {
        p_actor: realMember.id, p_roster_version: "x", p_split: "equal", p_participants: null, p_amounts: null, p_household_agreed: true,
      });
      expect(startReal.error?.message).toBe("not_allowed");
      expect((await other.client.rpc("finish_demo_checkout", {
        p_actor: realMember.id, p_practice: randomUUID(), p_outcome: "success", p_today: today,
      })).error?.message).toBe("not_allowed");
      expect((await other.client.rpc("demo_checkout_status", { p_household: demo })).error?.message).toBe("not_allowed");

      const m = await members(owner.client, demo);
      expect((await other.client.rpc("finish_demo_checkout", {
        p_actor: m.idOf(YOU), p_practice: randomUUID(), p_outcome: "cancel", p_today: today,
      })).error).not.toBeNull();
      const forged = await owner.client.from("demo_checkout_practice").update({ status: "pending" }).eq("household_id", demo).select();
      expect(forged.data ?? []).toEqual([]);
      // A real Household gets no practice row, even from the secret key.
      const admin = await adminClient().from("demo_checkout_practice").insert({
        household_id: real, purchaser_id: realMember.id, split: "equal", shares: [],
      });
      expect(admin.error?.message).toBe("demo_only");
      expect(await realPurchaseRows(real)).toEqual({ orders: 0, attempts: 0, entitlements: 0 });
    });

    it("a real Household with Pro still can't practise", async () => {
      await grantPro(real);
      const realMember = (await other.client.from("members").select("id").eq("household_id", real).single()).data!;
      const startReal = await other.client.rpc("start_demo_checkout", {
        p_actor: realMember.id, p_roster_version: "x", p_split: "equal", p_participants: null, p_amounts: null, p_household_agreed: true,
      });
      expect(startReal.error?.message).toBe("not_allowed");
    });
  });

  describe("reset_demo", () => {
    it("restores the Spec 5 sample data and clears practice, goals, badges and preferences", async () => {
      const m = await members(owner.client, demo);
      const c = owner.client;
      const ok = (r: { error: unknown }) => expect(r.error).toBeNull();
      const bedSheets = (await c.from("schedules").select("id").eq("household_id", demo).eq("name", "Change bed sheets").single()).data!;
      ok(await c.rpc("pause_schedule", { p_actor: m.idOf(YOU), p_schedule: bedSheets.id }));
      ok(await c.rpc("set_weekly_goal", {
        p_actor: m.idOf("Sam"), p_today: today, p_week_start: demoWeekStart(today), p_target_percent: 50, p_reward: "Pizza",
      }));
      ok(await c.rpc("set_celebration_preferences", { p_actor: m.idOf(YOU), p_show_celebrations: false, p_reduce_motion: true }));

      const r1 = await c.rpc("reset_demo", { p_household: demo, p_today: today });
      expect(r1.error).toBeNull();
      const first = await spec5Snapshot(c, demo, today);
      expect(first.practice).toBeNull();
      expect(first.goals).toEqual([
        { week_start: demoWeekStart(today), target_percent: 80, reward: "Choose movie night", active: true, set_by: "Priya", celebrated_at: null },
      ]);
      expect(first.schedules.map((s) => [s[0], s[5]])).toEqual([
        ["Change bed sheets", null],
        ["Take out recycling", null],
      ]);
      expect(first.badges).toEqual([["Priya", "recurring_done", null, true]]);
      expect(first.expenses.map((e) => e.description)).not.toContain("Household Pro upgrade (practice)");
      expect(first.expenses.find((e) => e.description === "Electricity bill")!.total_minor).toBe(120000);
      const { data: prefs } = await adminClient().from("celebration_preferences").select("member_id").in("member_id", m.list.map((x) => x.id));
      expect(prefs).toEqual([]);

      // Idempotent: a second reset gives the same Demo.
      const r2 = await c.rpc("reset_demo", { p_household: demo, p_today: today });
      expect(r2.error).toBeNull();
      expect(await spec5Snapshot(c, demo, today)).toEqual(first);
      expect(await realPurchaseRows(demo)).toEqual({ orders: 0, attempts: 0, entitlements: 0 });

      // And practice can start over.
      const status = await c.rpc("demo_checkout_status", { p_household: demo });
      const started = await c.rpc("start_demo_checkout", {
        p_actor: m.idOf(YOU),
        p_roster_version: (status.data as { preview: { roster_version: string } }).preview.roster_version,
        p_split: "equal", p_participants: m.list.map((x) => x.id), p_amounts: null, p_household_agreed: true,
      });
      expect(started.data).toMatchObject({ status: "created" });
    });
  });
});
