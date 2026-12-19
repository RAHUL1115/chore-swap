/**
 * Seam 2: equal membership and Invites (spec 4, S4-T2), through supabase-js as
 * signed-in test Accounts. Every current Member of a real Household is equal:
 * any of them invites, only an Invite's creator sees and cancels it, and a
 * Member who left and comes back with a fresh Invite is the same Member again.
 * Decisions: docs/adr/0001-adminless-households.md, docs/specs/01-database-design.md ("Spec 4 decisions").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { loadHouseholds } from "@/lib/household/load-households";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

const INVITE_COLUMNS = "id, household_id, email, created_by, created_at, expires_at, used_at, used_by, cancelled_at";
const createdHouseholds: string[] = [];

async function createHousehold(client: SupabaseClient, name: string): Promise<string> {
  const { data, error } = await client.rpc("create_household", { p_name: name });
  expect(error).toBeNull();
  createdHouseholds.push(data as string);
  return data as string;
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

async function invite(client: SupabaseClient, actor: string, email: string) {
  const { data, error } = await client.rpc("create_invite", { p_actor: actor, p_email: email });
  expect(error).toBeNull();
  return data as { id: string; token: string };
}

async function join(account: TestAccount, token: string) {
  const { data, error } = await account.client.rpc("accept_invite", { p_token: token });
  expect(error).toBeNull();
  return data as string;
}

async function listing(account: TestAccount, household: string) {
  const all = await loadHouseholds(account.client as SupabaseClient<Database>, new Date());
  expect(all).not.toBeNull();
  return all!.find((h) => h.id === household);
}

/** Ends a membership the way a departure will (S4-T4 owns the real action). */
async function makeFormer(member: string) {
  const { error } = await adminClient()
    .from("members")
    .update({ left_at: new Date().toISOString(), left_reason: "left" })
    .eq("id", member);
  expect(error).toBeNull();
}

describe("equal membership", () => {
  let creator: TestAccount;
  let flatmate: TestAccount;
  let newcomer: TestAccount;
  let flat: string;
  let creatorMember: string;
  let flatmateMember: string;

  beforeAll(async () => {
    creator = await createTestAccount("Rahul");
    flatmate = await createTestAccount("Maya");
    newcomer = await createTestAccount("Sam");
    flat = await createHousehold(creator.client, "Equal flat");
    creatorMember = await memberId(creator, flat);
    await join(flatmate, (await invite(creator.client, creatorMember, flatmate.email)).token);
    flatmateMember = await memberId(flatmate, flat);
  });

  afterAll(async () => {
    if (createdHouseholds.length) {
      const { error } = await adminClient().from("households").delete().in("id", createdHouseholds);
      expect(error).toBeNull();
    }
    await deleteTestAccounts();
  });

  it("gives the creator no special mark: every Member is active and nobody is the Admin", async () => {
    const { data } = await creator.client
      .from("members")
      .select("account_id, is_admin, left_at, left_reason")
      .eq("household_id", flat)
      .order("created_at");
    expect(data).toEqual([
      { account_id: creator.id, is_admin: false, left_at: null, left_reason: null },
      { account_id: flatmate.id, is_admin: false, left_at: null, left_reason: null },
    ]);
  });

  describe("Invites", () => {
    it("lets a Member who didn't create the Household invite, attributed to them", async () => {
      const made = await invite(flatmate.client, flatmateMember, "friend@example.test");
      const { data } = await flatmate.client.from("invites").select(INVITE_COLUMNS).eq("id", made.id).single();
      expect(data).toMatchObject({ household_id: flat, email: "friend@example.test", created_by: flatmateMember });
      const { data: log } = await creator.client
        .from("activity")
        .select("kind, summary, actor_member_id")
        .eq("household_id", flat)
        .order("id", { ascending: false })
        .limit(1);
      expect(log).toEqual([{ kind: "invite_created", summary: "Maya invited friend@example.test", actor_member_id: flatmateMember }]);
    });

    it("shows each Member only the Invites they created", async () => {
      const mine = await invite(creator.client, creatorMember, "only-mine@example.test");
      const theirs = await invite(flatmate.client, flatmateMember, "only-theirs@example.test");

      const { data: creatorSees } = await creator.client.from("invites").select("id").eq("household_id", flat);
      const { data: flatmateSees } = await flatmate.client.from("invites").select("id").eq("household_id", flat);
      expect(creatorSees!.map((i) => i.id)).toContain(mine.id);
      expect(creatorSees!.map((i) => i.id)).not.toContain(theirs.id);
      expect(flatmateSees!.map((i) => i.id)).toContain(theirs.id);
      expect(flatmateSees!.map((i) => i.id)).not.toContain(mine.id);
    });

    it("refuses to cancel another Member's Invite, from their Member or one's own", async () => {
      const theirs = await invite(flatmate.client, flatmateMember, "keep-me@example.test");
      expect((await creator.client.rpc("cancel_invite", { p_actor: creatorMember, p_invite: theirs.id })).error?.message).toBe(
        "invite_not_found",
      );
      expect((await creator.client.rpc("cancel_invite", { p_actor: flatmateMember, p_invite: theirs.id })).error?.message).toBe(
        "not_allowed",
      );
      const { data } = await adminClient().from("invites").select("cancelled_at").eq("id", theirs.id).single();
      expect(data!.cancelled_at).toBeNull();

      expect((await flatmate.client.rpc("cancel_invite", { p_actor: flatmateMember, p_invite: theirs.id })).error).toBeNull();
      const { data: after } = await adminClient().from("invites").select("cancelled_at").eq("id", theirs.id).single();
      expect(after!.cancelled_at).not.toBeNull();
    });

    it("never cancels another Member's pending Invite when someone invites the same email again", async () => {
      const first = await invite(flatmate.client, flatmateMember, "twice@example.test");
      const second = await invite(creator.client, creatorMember, "twice@example.test");
      const { data } = await adminClient().from("invites").select("id, cancelled_at").in("id", [first.id, second.id]);
      expect(data!.every((i) => i.cancelled_at === null)).toBe(true);

      // Replacing one's own earlier Invite still cancels that one.
      const third = await invite(creator.client, creatorMember, "twice@example.test");
      const { data: rows } = await adminClient().from("invites").select("id, cancelled_at").in("id", [first.id, second.id, third.id]);
      const cancelled = new Map(rows!.map((r) => [r.id, r.cancelled_at !== null]));
      expect(cancelled).toEqual(new Map([[first.id, false], [second.id, true], [third.id, false]]));
    });

    it("closes the other pending Invites for an email once its person joins", async () => {
      const joiner = await createTestAccount("Ira");
      const fromFlatmate = await invite(flatmate.client, flatmateMember, joiner.email);
      const fromCreator = await invite(creator.client, creatorMember, joiner.email);
      await join(joiner, fromCreator.token);
      const { data } = await adminClient().from("invites").select("used_at, cancelled_at").eq("id", fromFlatmate.id).single();
      expect(data!.used_at).toBeNull();
      expect(data!.cancelled_at).not.toBeNull();
      expect((await joiner.client.rpc("accept_invite", { p_token: fromFlatmate.token })).error?.message).toBe("invite_cancelled");
    });

    it("counts on the Households page only the person's own pending Invites", async () => {
      const house = await createHousehold(creator.client, "Count flat");
      const me = await memberId(creator, house);
      const other = await createTestAccount("Dev");
      await join(other, (await invite(creator.client, me, other.email)).token);
      const otherMember = await memberId(other, house);

      await invite(creator.client, me, "c1@example.test");
      await invite(other.client, otherMember, "o1@example.test");
      await invite(other.client, otherMember, "o2@example.test");

      expect(await listing(creator, house)).toEqual({
        id: house,
        name: "Count flat",
        isDemo: false,
        archived: false,
        memberCount: 2,
        pendingInviteCount: 1,
      });
      expect(await listing(other, house)).toMatchObject({ memberCount: 2, pendingInviteCount: 2 });
    });

    it("still allows no Invites in a Demo household", async () => {
      const { data: demo } = await newcomer.client.rpc("create_my_demo", { p_today: serverToday() });
      const { data: you } = await newcomer.client.from("members").select("id").eq("household_id", demo).eq("demo_slot", "you").single();
      expect((await newcomer.client.rpc("create_invite", { p_actor: you!.id, p_email: "demo@example.test" })).error?.message).toBe(
        "not_allowed",
      );
    });
  });

  describe("a Household from before equal membership", () => {
    it("keeps its Members, Invite attribution and counts, and lets the creator and others invite as equals", async () => {
      const legacyCreator = await createTestAccount("Old Admin");
      const legacyMember = await createTestAccount("Old Member");
      const house = await createHousehold(legacyCreator.client, "Legacy flat");
      const adminMember = await memberId(legacyCreator, house);
      await join(legacyMember, (await invite(legacyCreator.client, adminMember, legacyMember.email)).token);
      const otherMember = await memberId(legacyMember, house);
      const oldInvite = await invite(legacyCreator.client, adminMember, "old-pending@example.test");
      // As spec 2 stored it: the creator flagged as the Admin.
      expect((await adminClient().from("members").update({ is_admin: true }).eq("id", adminMember)).error).toBeNull();

      expect(await listing(legacyCreator, house)).toMatchObject({ memberCount: 2, pendingInviteCount: 1 });
      expect(await listing(legacyMember, house)).toMatchObject({ memberCount: 2, pendingInviteCount: 0 });
      const { data: attributed } = await legacyCreator.client.from("invites").select("created_by").eq("id", oldInvite.id).single();
      expect(attributed!.created_by).toBe(adminMember);

      // The old flag grants nothing: the other Member invites, and the creator can't cancel it.
      const fromOther = await invite(legacyMember.client, otherMember, "new-from-member@example.test");
      expect((await legacyCreator.client.rpc("cancel_invite", { p_actor: adminMember, p_invite: fromOther.id })).error?.message).toBe(
        "invite_not_found",
      );
      await invite(legacyCreator.client, adminMember, "new-from-creator@example.test");
      expect(await listing(legacyCreator, house)).toMatchObject({ memberCount: 2, pendingInviteCount: 2 });
      expect(await listing(legacyMember, house)).toMatchObject({ memberCount: 2, pendingInviteCount: 1 });
    });
  });

  describe("Former Members", () => {
    let leaver: TestAccount;
    let house: string;
    let houseCreator: string;
    let leaverMember: string;

    beforeAll(async () => {
      leaver = await createTestAccount("Priya");
      house = await createHousehold(creator.client, "Former flat");
      houseCreator = await memberId(creator, house);
      await join(leaver, (await invite(creator.client, houseCreator, leaver.email)).token);
      leaverMember = await memberId(leaver, house);
      const today = serverToday();
      const added = await leaver.client.rpc("add_chore", {
        p_actor: leaverMember, p_name: "Leaver's chore", p_due_date: today, p_effort: 2, p_today: today,
      });
      expect(added.error).toBeNull();
      await makeFormer(leaverMember);
    });

    it("can no longer read the Household or act in it", async () => {
      for (const table of ["households", "members", "chores", "swap_requests", "activity", "invites"]) {
        const column = table === "households" ? "id" : "household_id";
        const { data, error } = await leaver.client.from(table).select("id").eq(column, house);
        expect(error).toBeNull();
        expect(data).toEqual([]);
      }
      const today = serverToday();
      const write = await leaver.client.rpc("add_chore", {
        p_actor: leaverMember, p_name: "After leaving", p_due_date: today, p_effort: 1, p_today: today,
      });
      expect(write.error?.message).toBe("not_allowed");
      expect((await leaver.client.rpc("create_invite", { p_actor: leaverMember, p_email: "x@example.test" })).error?.message).toBe(
        "not_allowed",
      );
      expect((await listing(leaver, house))).toBeUndefined();
    });

    it("stays on record for the remaining Members but isn't counted as a Member", async () => {
      const { data } = await creator.client.from("members").select("id, left_at").eq("household_id", house);
      expect(data!.find((m) => m.id === leaverMember)!.left_at).not.toBeNull();
      expect(await listing(creator, house)).toMatchObject({ memberCount: 1 });
    });

    it("can be invited again, and rejoining reactivates the same Member with its history", async () => {
      const back = await invite(creator.client, houseCreator, leaver.email);
      expect(await join(leaver, back.token)).toBe(house);

      const { data: rows } = await adminClient()
        .from("members")
        .select("id, left_at, left_reason")
        .eq("household_id", house)
        .eq("account_id", leaver.id);
      expect(rows).toEqual([{ id: leaverMember, left_at: null, left_reason: null }]);

      const { data: chores } = await leaver.client.from("chores").select("name, assignee_id").eq("household_id", house);
      expect(chores).toEqual([{ name: "Leaver's chore", assignee_id: null }]);
      const { data: log } = await creator.client
        .from("activity")
        .select("kind, summary, actor_member_id")
        .eq("household_id", house)
        .order("id", { ascending: false })
        .limit(1);
      expect(log).toEqual([{ kind: "member_rejoined", summary: "Priya rejoined Former flat", actor_member_id: leaverMember }]);
      expect(await listing(creator, house)).toMatchObject({ memberCount: 2 });
    });
  });

  describe("notifications", () => {
    it("tells the other current Members when someone joins or rejoins, and only the recipient reads or clears theirs", async () => {
      const house = await createHousehold(creator.client, "Notified flat");
      const me = await memberId(creator, house);
      const joiner = await createTestAccount("Noor");
      await join(joiner, (await invite(creator.client, me, joiner.email)).token);

      const { data: mine, error } = await creator.client
        .from("notifications")
        .select("id, household_id, account_id, kind, summary, read_at")
        .eq("household_id", house);
      expect(error).toBeNull();
      expect(mine).toEqual([
        { id: expect.any(Number), household_id: house, account_id: creator.id, kind: "member_joined", summary: "Noor joined Notified flat", read_at: null },
      ]);
      // The joiner isn't told about their own join, and can't read anyone else's.
      const { data: theirs } = await joiner.client.from("notifications").select("id").eq("household_id", house);
      expect(theirs).toEqual([]);

      expect((await joiner.client.rpc("mark_notifications_read", { p_ids: [mine![0].id] })).error).toBeNull();
      const { data: still } = await creator.client.from("notifications").select("read_at").eq("id", mine![0].id).single();
      expect(still!.read_at).toBeNull();

      expect((await creator.client.rpc("mark_notifications_read", { p_ids: [mine![0].id] })).error).toBeNull();
      const { data: read } = await creator.client.from("notifications").select("read_at").eq("id", mine![0].id).single();
      expect(read!.read_at).not.toBeNull();

      const direct = await creator.client.from("notifications").update({ read_at: null }).eq("id", mine![0].id).select("id");
      expect(direct.data ?? []).toEqual([]);
    });
  });
});
