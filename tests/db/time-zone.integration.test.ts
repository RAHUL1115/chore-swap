/**
 * Seam 2: the Household time zone and calendar (spec 4, S4-T5), through
 * supabase-js as signed-in test Accounts. A real Household's "today", This
 * week and Next week follow its shared time zone (UTC until one is chosen); a
 * new Household starts with its creator's zone; an existing one picks its
 * first zone directly (later changes go through a vote, S4-T3). The Demo
 * calendar keeps following the browser's date (see demo.integration.test.ts).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, weekStart } from "@/lib/rules";
import { zonedToday } from "@/lib/household/today";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

const createdHouseholds: string[] = [];

async function createHousehold(client: SupabaseClient, name: string, timeZone?: string): Promise<string> {
  const args = timeZone === undefined ? { p_name: name } : { p_name: name, p_time_zone: timeZone };
  const { data, error } = await client.rpc("create_household", args);
  expect(error).toBeNull();
  createdHouseholds.push(data as string);
  return data as string;
}

async function timeZoneOf(client: SupabaseClient, household: string): Promise<string | null> {
  const { data, error } = await client.from("households").select("time_zone").eq("id", household).single();
  expect(error).toBeNull();
  return data!.time_zone;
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

/** A zone change the way the S4-T3 vote will apply it. */
async function changeZone(household: string, timeZone: string | null) {
  const { error } = await adminClient().from("households").update({ time_zone: timeZone }).eq("id", household);
  expect(error).toBeNull();
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

describe("Household time zone and calendar", () => {
  let ada: TestAccount;
  let ben: TestAccount;
  let stranger: TestAccount;

  beforeAll(async () => {
    [ada, ben, stranger] = await Promise.all([
      createTestAccount("Ada"),
      createTestAccount("Ben"),
      createTestAccount("Stranger"),
    ]);
  });

  afterAll(async () => {
    if (createdHouseholds.length) await adminClient().from("households").delete().in("id", createdHouseholds);
    await deleteTestAccounts();
  });

  describe("a new Household", () => {
    it("starts with its creator's time zone", async () => {
      const flat = await createHousehold(ada.client, "Zoned flat", "Asia/Kolkata");
      expect(await timeZoneOf(ada.client, flat)).toBe("Asia/Kolkata");
    });

    it("falls back to no zone (UTC) when the creator's zone is missing or unknown", async () => {
      expect(await timeZoneOf(ada.client, await createHousehold(ada.client, "Zoneless flat"))).toBeNull();
      expect(await timeZoneOf(ada.client, await createHousehold(ada.client, "Odd flat", "Mars/Olympus"))).toBeNull();
    });
  });

  describe("set_household_time_zone (first selection)", () => {
    let flat: string;
    let adaMember: string;

    beforeAll(async () => {
      flat = await createHousehold(ada.client, "Existing flat");
      adaMember = await memberId(ada, flat);
    });

    it("refuses a name that isn't a time zone", async () => {
      expectRpcError(
        await ada.client.rpc("set_household_time_zone", { p_actor: adaMember, p_time_zone: "Mars/Olympus" }),
        "invalid_time_zone",
      );
      expect(await timeZoneOf(ada.client, flat)).toBeNull();
    });

    it("refuses anyone who isn't a current Member", async () => {
      expectRpcError(
        await stranger.client.rpc("set_household_time_zone", { p_actor: adaMember, p_time_zone: "Europe/Paris" }),
        "not_allowed",
      );
      expect(await timeZoneOf(ada.client, flat)).toBeNull();
    });

    it("lets any Member choose the first zone directly, and logs it", async () => {
      const { error } = await ada.client.rpc("set_household_time_zone", {
        p_actor: adaMember,
        p_time_zone: "Europe/Paris",
      });
      expect(error).toBeNull();
      expect(await timeZoneOf(ada.client, flat)).toBe("Europe/Paris");
      const { data } = await ada.client
        .from("activity")
        .select("kind, summary, actor_member_id")
        .eq("household_id", flat)
        .order("id", { ascending: false })
        .limit(1)
        .single();
      expect(data).toEqual({
        kind: "time_zone_set",
        summary: "Ada set the Household's time zone to Europe/Paris",
        actor_member_id: adaMember,
      });
    });

    it("refuses once a zone is set: later changes need a vote", async () => {
      expectRpcError(
        await ada.client.rpc("set_household_time_zone", { p_actor: adaMember, p_time_zone: "Europe/Berlin" }),
        "time_zone_already_set",
      );
      expect(await timeZoneOf(ada.client, flat)).toBe("Europe/Paris");
    });

    it("refuses a Demo household, whose calendar stays on the browser's date", async () => {
      const { data: demo } = await ben.client.rpc("create_my_demo", { p_today: serverToday() });
      const { data: you } = await ben.client
        .from("members")
        .select("id")
        .eq("household_id", demo as string)
        .eq("demo_slot", "you")
        .single();
      expectRpcError(
        await ben.client.rpc("set_household_time_zone", { p_actor: you!.id, p_time_zone: "Europe/Paris" }),
        "not_allowed",
      );
    });
  });

  describe("household_today", () => {
    let flat: string;

    beforeAll(async () => {
      flat = await createHousehold(ada.client, "Calendar flat");
    });

    async function today(client: SupabaseClient, at: string) {
      return client.rpc("household_today", { p_household: flat, p_at: at });
    }

    it("is the date in UTC until the Household has a zone", async () => {
      expect((await today(ada.client, "2026-12-20T23:30:00Z")).data).toBe("2026-12-20");
    });

    it("rolls over at midnight in the Household's zone, and follows a zone change", async () => {
      await changeZone(flat, "Asia/Tokyo");
      // Sunday 15:00 UTC is already Monday in Tokyo.
      expect((await today(ada.client, "2026-12-20T14:59:00Z")).data).toBe("2026-12-20");
      expect((await today(ada.client, "2026-12-20T15:00:00Z")).data).toBe("2026-12-21");

      await changeZone(flat, "America/Los_Angeles");
      expect((await today(ada.client, "2026-12-21T07:59:00Z")).data).toBe("2026-12-20");
      expect((await today(ada.client, "2026-12-21T08:00:00Z")).data).toBe("2026-12-21");
    });

    it("is hidden from anyone who can't see the Household", async () => {
      expectRpcError(await today(stranger.client, "2026-12-20T12:00:00Z"), "not_allowed");
    });
  });

  describe("due dates in a real Household follow its zone", () => {
    // UTC+14 and UTC−11: 25 hours apart, so their dates always differ.
    const zones = ["Pacific/Kiritimati", "Pacific/Pago_Pago"];

    it.each(zones)("accepts This week and Next week as counted in %s", async (zone) => {
      const flat = await createHousehold(ada.client, `Flat in ${zone}`, zone);
      const actor = await memberId(ada, flat);
      const today = zonedToday(zone);
      expect((await ada.client.rpc("household_today", { p_household: flat })).data).toBe(today);

      const monday = weekStart(today);
      const add = (due: string, pToday = today) =>
        ada.client.rpc("add_chore", {
          p_actor: actor,
          p_today: pToday,
          p_name: "Bins",
          p_due_date: due,
          p_effort: 1,
        });

      expect((await add(monday)).error).toBeNull();
      expect((await add(addDays(monday, 13))).error).toBeNull();
      expectRpcError(await add(addDays(monday, -1)), "due_outside_range");
      expectRpcError(await add(addDays(monday, 14)), "due_outside_range");
      // The browser's "today" must still be close to the Household's.
      expectRpcError(await add(monday, addDays(today, 3)), "invalid_today");

      const { data: chore } = await ada.client
        .from("chores")
        .select("id")
        .eq("household_id", flat)
        .eq("due_date", monday)
        .single();
      const edit = (due: string) =>
        ada.client.rpc("edit_chore", {
          p_actor: actor,
          p_today: today,
          p_chore: chore!.id,
          p_name: "Bins",
          p_due_date: due,
          p_effort: 1,
          p_room: "",
          p_notes: "",
        });
      expectRpcError(await edit(addDays(monday, 14)), "due_outside_range");
      expect((await edit(addDays(monday, 7))).error).toBeNull();
    });

    it("keeps existing plain due dates when the zone changes", async () => {
      const flat = await createHousehold(ada.client, "Moving flat", "Pacific/Kiritimati");
      const actor = await memberId(ada, flat);
      const today = zonedToday("Pacific/Kiritimati");
      const due = addDays(weekStart(today), 3);
      const { data: id } = await ada.client.rpc("add_chore", {
        p_actor: actor,
        p_today: today,
        p_name: "Hoover",
        p_due_date: due,
        p_effort: 2,
      });
      await changeZone(flat, "Pacific/Pago_Pago");
      const { data } = await ada.client.from("chores").select("due_date").eq("id", id as string).single();
      expect(data!.due_date).toBe(due);
    });
  });
});
