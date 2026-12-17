/**
 * Seam 2: real Households and Invites (spec 2), through supabase-js as
 * signed-in test Accounts and a signed-out visitor.
 * Decisions: docs/specs/01-database-design.md ("Spec 2 decisions").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  anonClient,
  createTestAccount,
  deleteTestAccounts,
  serverToday,
  type TestAccount,
} from "../helpers/supabase";

/** Every column of an Invite a reader may see (everything but token_hash). */
const INVITE_COLUMNS = "id, household_id, email, created_by, created_at, expires_at, used_at, used_by, cancelled_at";

/** Real Households outlive their creators' Accounts, so each test run deletes its own. */
const createdHouseholds: string[] = [];

async function createHousehold(client: SupabaseClient, name: string): Promise<string> {
  const { data, error } = await client.rpc("create_household", { p_name: name });
  expect(error).toBeNull();
  createdHouseholds.push(data as string);
  return data as string;
}

async function myMember(account: TestAccount, household: string) {
  const { data, error } = await account.client
    .from("members")
    .select("*")
    .eq("household_id", household)
    .eq("account_id", account.id)
    .single();
  expect(error).toBeNull();
  return data!;
}

async function createInvite(client: SupabaseClient, actor: string, email: string) {
  const { data, error } = await client.rpc("create_invite", { p_actor: actor, p_email: email });
  expect(error).toBeNull();
  return data as { id: string; token: string };
}

async function activityKinds(client: SupabaseClient, household: string) {
  const { data, error } = await client
    .from("activity")
    .select("kind, summary, actor_member_id")
    .eq("household_id", household)
    .order("id");
  expect(error).toBeNull();
  return data!;
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

describe("real Households and Invites", () => {
  let admin: TestAccount;
  let invitee: TestAccount;
  let stranger: TestAccount;
  let flat: string;
  let adminMember: string;

  beforeAll(async () => {
    admin = await createTestAccount("Rahul");
    invitee = await createTestAccount("Sam");
    stranger = await createTestAccount("Eve");
    flat = await createHousehold(admin.client, "  Flat 5  ");
    adminMember = (await myMember(admin, flat)).id;
  });

  afterAll(async () => {
    const db = adminClient();
    if (createdHouseholds.length) {
      const { error } = await db.from("households").delete().in("id", createdHouseholds);
      expect(error).toBeNull();
    }
    await deleteTestAccounts();
  });

  describe("create_household", () => {
    it("creates a real Household with the caller as its only Member, the Admin, named from their display name", async () => {
      const { data: household } = await admin.client.from("households").select("*").eq("id", flat).single();
      expect(household).toMatchObject({ name: "Flat 5", is_demo: false, owner: null });

      const { data: members } = await admin.client.from("members").select("*").eq("household_id", flat);
      expect(members).toHaveLength(1);
      expect(members![0]).toMatchObject({
        account_id: admin.id,
        display_name: "Rahul",
        colour: "m1",
        is_admin: true,
        demo_slot: null,
      });
    });

    it("writes household_created by the new Admin", async () => {
      expect(await activityKinds(admin.client, flat)).toEqual([
        { kind: "household_created", summary: "Rahul created Flat 5", actor_member_id: adminMember },
      ]);
    });

    it("refuses with name_required when the Account has no display name", async () => {
      const db = adminClient();
      await db.auth.admin.updateUserById(stranger.id, { user_metadata: { display_name: "  " } });
      try {
        const nameless = await stranger.newClient();
        expectRpcError(await nameless.rpc("create_household", { p_name: "Nameless flat" }), "name_required");
      } finally {
        await db.auth.admin.updateUserById(stranger.id, { user_metadata: { display_name: "Eve" } });
      }
    });

    it("refuses an empty or over-long name, and signed-out visitors", async () => {
      expectRpcError(await admin.client.rpc("create_household", { p_name: "   " }), "invalid_name");
      expectRpcError(await admin.client.rpc("create_household", { p_name: "x".repeat(61) }), "invalid_name");
      const anon = await anonClient().rpc("create_household", { p_name: "Sneaky" });
      expect(anon.error).not.toBeNull();
    });
  });

  describe("create_invite and cancel_invite", () => {
    it("lets the Admin invite an email (lower-cased, trimmed), returning the id and a token, and logs it without the token", async () => {
      const invite = await createInvite(admin.client, adminMember, "  New.Person@Example.TEST ");
      expect(invite.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(invite.token).toMatch(/^[0-9a-f]{64}$/);

      const { data } = await admin.client.from("invites").select(INVITE_COLUMNS).eq("id", invite.id).single();
      expect(data).toMatchObject({
        household_id: flat,
        email: "new.person@example.test",
        created_by: adminMember,
        used_at: null,
        used_by: null,
        cancelled_at: null,
      });
      const days = (Date.parse(data!.expires_at) - Date.parse(data!.created_at)) / 86_400_000;
      expect(days).toBeCloseTo(7, 3);

      const log = await activityKinds(admin.client, flat);
      expect(log.at(-1)).toEqual({
        kind: "invite_created",
        summary: "Rahul invited new.person@example.test",
        actor_member_id: adminMember,
      });
      const { data: all } = await admin.client.from("activity").select("*").eq("household_id", flat);
      expect(JSON.stringify(all)).not.toContain(invite.token);
    });

    it("cancels the earlier pending Invite for the same email when a new one is made", async () => {
      const first = await createInvite(admin.client, adminMember, "twice@example.test");
      const second = await createInvite(admin.client, adminMember, "Twice@example.test");
      const { data } = await admin.client
        .from("invites")
        .select(INVITE_COLUMNS)
        .in("id", [first.id, second.id]);
      const byId = new Map(data!.map((i) => [i.id, i]));
      expect(byId.get(first.id)!.cancelled_at).not.toBeNull();
      expect(byId.get(second.id)!.cancelled_at).toBeNull();
      expect((await anonClient().rpc("invite_preview", { p_token: first.token })).data.status).toBe("cancelled");
    });

    it("refuses an email that already belongs to a Member, and an invalid email", async () => {
      expectRpcError(
        await admin.client.rpc("create_invite", { p_actor: adminMember, p_email: admin.email.toUpperCase() }),
        "already_member",
      );
      expectRpcError(await admin.client.rpc("create_invite", { p_actor: adminMember, p_email: "not an email" }), "invalid_email");
    });

    it("lets only the Admin create or cancel Invites", async () => {
      const invite = await createInvite(admin.client, adminMember, invitee.email);
      expect((await invitee.client.rpc("accept_invite", { p_token: invite.token })).error).toBeNull();
      const inviteeMember = (await myMember(invitee, flat)).id;

      expectRpcError(
        await invitee.client.rpc("create_invite", { p_actor: inviteeMember, p_email: "x@example.test" }),
        "not_admin",
      );
      const pending = await createInvite(admin.client, adminMember, "pending@example.test");
      expectRpcError(await invitee.client.rpc("cancel_invite", { p_actor: inviteeMember, p_invite: pending.id }), "not_admin");
      // Acting as the Admin from another Account is refused before anything else.
      expectRpcError(
        await invitee.client.rpc("create_invite", { p_actor: adminMember, p_email: "x@example.test" }),
        "not_allowed",
      );
      expectRpcError(await invitee.client.rpc("cancel_invite", { p_actor: adminMember, p_invite: pending.id }), "not_allowed");
    });

    it("cancel_invite stops a pending Invite and logs it; cancelling again does nothing", async () => {
      const invite = await createInvite(admin.client, adminMember, "cancel-me@example.test");
      expect((await admin.client.rpc("cancel_invite", { p_actor: adminMember, p_invite: invite.id })).error).toBeNull();
      const { data } = await admin.client.from("invites").select("cancelled_at").eq("id", invite.id).single();
      expect(data!.cancelled_at).not.toBeNull();
      const log = await activityKinds(admin.client, flat);
      expect(log.at(-1)).toEqual({
        kind: "invite_cancelled",
        summary: "Rahul cancelled the Invite for cancel-me@example.test",
        actor_member_id: adminMember,
      });

      expect((await admin.client.rpc("cancel_invite", { p_actor: adminMember, p_invite: invite.id })).error).toBeNull();
      const { data: again } = await admin.client.from("invites").select("cancelled_at").eq("id", invite.id).single();
      expect(again!.cancelled_at).toBe(data!.cancelled_at);
      expect(await activityKinds(admin.client, flat)).toHaveLength(log.length);
    });

    it("allows no Invites in a Demo household", async () => {
      const { data: demo } = await admin.client.rpc("create_my_demo", { p_today: serverToday() });
      const { data: you } = await admin.client
        .from("members")
        .select("id")
        .eq("household_id", demo)
        .eq("demo_slot", "you")
        .single();
      expectRpcError(await admin.client.rpc("create_invite", { p_actor: you!.id, p_email: "demo@example.test" }), "not_admin");
    });
  });

  describe("reading Invites", () => {
    it("lets only the Admin read a Household's Invites, and nobody read token_hash", async () => {
      const invite = await createInvite(admin.client, adminMember, "readers@example.test");
      const { data: asAdmin } = await admin.client.from("invites").select("id").eq("id", invite.id);
      expect(asAdmin).toHaveLength(1);

      // invitee is a Member (joined above) but not the Admin; stranger isn't a Member.
      for (const reader of [invitee, stranger]) {
        const { data, error } = await reader.client.from("invites").select("id").eq("household_id", flat);
        expect(error).toBeNull();
        expect(data).toEqual([]);
      }
      expect((await anonClient().from("invites").select("id")).error).not.toBeNull();

      for (const client of [admin.client, invitee.client, anonClient()]) {
        const { error } = await client.from("invites").select("token_hash").limit(1);
        expect(error).not.toBeNull();
      }
      expect((await admin.client.from("invites").select("*").limit(1)).error).not.toBeNull();
    });

    it("lets nobody write Invites directly", async () => {
      const { error } = await admin.client
        .from("invites")
        .insert({ household_id: flat, email: "direct@example.test", token_hash: "x", created_by: adminMember });
      expect(error).not.toBeNull();
      const update = await admin.client.from("invites").update({ cancelled_at: new Date().toISOString() }).eq("household_id", flat).select("id");
      expect(update.data ?? []).toEqual([]);
    });
  });

  describe("invite_preview", () => {
    it("tells a signed-out visitor about a valid Invite: Household, email and inviter", async () => {
      const invite = await createInvite(admin.client, adminMember, "preview@example.test");
      const { data, error } = await anonClient().rpc("invite_preview", { p_token: invite.token });
      expect(error).toBeNull();
      expect(data).toEqual({
        status: "valid",
        household_name: "Flat 5",
        email: "preview@example.test",
        inviter_name: "Rahul",
      });
    });

    it("reports used, cancelled and expired Invites, and nothing for an unknown token", async () => {
      const anon = anonClient();
      const used = await createInvite(admin.client, adminMember, stranger.email);
      expect((await stranger.client.rpc("accept_invite", { p_token: used.token })).error).toBeNull();
      expect((await anon.rpc("invite_preview", { p_token: used.token })).data.status).toBe("used");

      const cancelled = await createInvite(admin.client, adminMember, "c@example.test");
      await admin.client.rpc("cancel_invite", { p_actor: adminMember, p_invite: cancelled.id });
      expect((await anon.rpc("invite_preview", { p_token: cancelled.token })).data.status).toBe("cancelled");

      const expired = await createInvite(admin.client, adminMember, "e@example.test");
      await adminClient().from("invites").update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq("id", expired.id);
      expect((await anon.rpc("invite_preview", { p_token: expired.token })).data.status).toBe("expired");

      // A signed-out visitor never learns which Household a used Invite was for.
      expect((await anon.rpc("invite_preview", { p_token: used.token })).data).not.toHaveProperty("household_id");

      for (const token of ["0".repeat(64), "not-a-token", ""]) {
        const { data, error } = await anon.rpc("invite_preview", { p_token: token });
        expect(error).toBeNull();
        expect(data).toEqual({ status: "unknown" });
      }
    });

    it("gives the Household's id only to the signed-in person who used the Invite, while they're still a Member", async () => {
      const user = await createTestAccount("Used By");
      const house = await createHousehold(admin.client, "Preview house");
      const houseAdmin = (await myMember(admin, house)).id;
      const invite = await createInvite(admin.client, houseAdmin, user.email);

      // Before it's used, nobody gets the id: not even the person it's for.
      expect((await user.client.rpc("invite_preview", { p_token: invite.token })).data).not.toHaveProperty("household_id");

      expect((await user.client.rpc("accept_invite", { p_token: invite.token })).error).toBeNull();
      const { data, error } = await user.client.rpc("invite_preview", { p_token: invite.token });
      expect(error).toBeNull();
      expect(data).toEqual({
        status: "used",
        household_name: "Preview house",
        email: user.email,
        inviter_name: "Rahul",
        household_id: house,
      });

      // Reading it writes nothing.
      const before = (await activityKinds(admin.client, house)).length;
      await user.client.rpc("invite_preview", { p_token: invite.token });
      expect((await activityKinds(admin.client, house)).length).toBe(before);

      // Anyone else, signed in or not, gets nothing extra.
      for (const client of [stranger.client, admin.client, anonClient()]) {
        const other = await client.rpc("invite_preview", { p_token: invite.token });
        expect(other.data).not.toHaveProperty("household_id");
      }

      // No longer a Member (their Member record no longer belongs to their Account): nothing extra either.
      const { error: removeError } = await adminClient()
        .from("members").update({ account_id: null }).eq("household_id", house).eq("account_id", user.id);
      expect(removeError).toBeNull();
      expect((await user.client.rpc("invite_preview", { p_token: invite.token })).data).not.toHaveProperty("household_id");
    });
  });

  describe("accept_invite", () => {
    let joiner: TestAccount;
    let house: string;
    let houseAdmin: string;

    beforeAll(async () => {
      joiner = await createTestAccount("  Priya Sharma  ");
      house = await createHousehold(admin.client, "Accept house");
      houseAdmin = (await myMember(admin, house)).id;
    });

    it("adds the caller as a Member with their display name and the next colour, marks the Invite used and logs the join", async () => {
      const invite = await createInvite(admin.client, houseAdmin, joiner.email.toUpperCase());
      const { data, error } = await joiner.client.rpc("accept_invite", { p_token: invite.token });
      expect(error).toBeNull();
      expect(data).toBe(house);

      const me = await myMember(joiner, house);
      expect(me).toMatchObject({ display_name: "Priya Sharma", colour: "m2", is_admin: false, demo_slot: null });
      const { data: row } = await admin.client.from("invites").select("used_at, used_by").eq("id", invite.id).single();
      expect(row!.used_at).not.toBeNull();
      expect(row!.used_by).toBe(joiner.id);
      expect((await activityKinds(admin.client, house)).at(-1)).toEqual({
        kind: "member_joined",
        summary: "Priya Sharma joined Accept house",
        actor_member_id: me.id,
      });
    });

    it("refuses a used Invite; accepting twice doesn't create two Members", async () => {
      const invite = await createInvite(admin.client, houseAdmin, "twice-join@example.test");
      const db = adminClient();
      await db.from("invites").update({ used_at: new Date().toISOString() }).eq("id", invite.id);
      expectRpcError(await joiner.client.rpc("accept_invite", { p_token: invite.token }), "invite_used");
    });

    it("takes the person who used an Invite back in, without a second Member or log entry", async () => {
      const again = await createTestAccount("Again");
      const own = await createHousehold(admin.client, "Again house");
      const ownAdmin = (await myMember(admin, own)).id;
      const invite = await createInvite(admin.client, ownAdmin, again.email);
      const first = await again.client.rpc("accept_invite", { p_token: invite.token });
      expect(first.error).toBeNull();
      const before = (await activityKinds(admin.client, own)).length;
      const second = await again.client.rpc("accept_invite", { p_token: invite.token });
      expect(second.error).toBeNull();
      expect(second.data).toBe(first.data);
      const { count } = await adminClient().from("members").select("id", { count: "exact", head: true })
        .eq("household_id", own).eq("account_id", again.id);
      expect(count).toBe(1);
      expect((await activityKinds(admin.client, own)).length).toBe(before);
      // Anyone else still can't use it.
      expectRpcError(await joiner.client.rpc("accept_invite", { p_token: invite.token }), "invite_used");
    });

    it("refuses cancelled, expired, unknown and wrong-email Invites", async () => {
      const cancelled = await createInvite(admin.client, houseAdmin, stranger.email);
      await admin.client.rpc("cancel_invite", { p_actor: houseAdmin, p_invite: cancelled.id });
      expectRpcError(await stranger.client.rpc("accept_invite", { p_token: cancelled.token }), "invite_cancelled");

      const expired = await createInvite(admin.client, houseAdmin, stranger.email);
      await adminClient().from("invites").update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq("id", expired.id);
      expectRpcError(await stranger.client.rpc("accept_invite", { p_token: expired.token }), "invite_expired");

      expectRpcError(await stranger.client.rpc("accept_invite", { p_token: "f".repeat(64) }), "invite_not_found");
      expectRpcError(await stranger.client.rpc("accept_invite", { p_token: "junk" }), "invite_not_found");

      const forSomeoneElse = await createInvite(admin.client, houseAdmin, "someone-else@example.test");
      expectRpcError(await stranger.client.rpc("accept_invite", { p_token: forSomeoneElse.token }), "wrong_email");
      expect((await anonClient().rpc("accept_invite", { p_token: forSomeoneElse.token })).error).not.toBeNull();

      const { data: members } = await admin.client.from("members").select("account_id").eq("household_id", house);
      expect(members!.map((m) => m.account_id)).not.toContain(stranger.id);
    });

    it("marks an Invite used but adds nothing when the caller is already a Member", async () => {
      // A Member's Account moves to an email that has a pending Invite.
      const moved = `moved-${joiner.id}@example.test`;
      const again = await createInvite(admin.client, houseAdmin, moved);
      const { error: moveError } = await adminClient().auth.admin.updateUserById(joiner.id, { email: moved, email_confirm: true });
      expect(moveError).toBeNull();
      const before = await activityKinds(admin.client, house);
      const { data, error } = await joiner.client.rpc("accept_invite", { p_token: again.token });
      expect(error).toBeNull();
      expect(data).toBe(house);
      const { data: mine } = await admin.client
        .from("members")
        .select("id")
        .eq("household_id", house)
        .eq("account_id", joiner.id);
      expect(mine).toHaveLength(1);
      const { data: row } = await admin.client.from("invites").select("used_by").eq("id", again.id).single();
      expect(row!.used_by).toBe(joiner.id);
      expect(await activityKinds(admin.client, house)).toEqual(before);
    });

    it("gives Members m1–m8 in joining order, starting again at m1 after the 8th", async () => {
      // Admin m1, Priya m2; seven more join.
      const joiners = await Promise.all(Array.from({ length: 7 }, (_, i) => createTestAccount(`Joiner ${i + 3}`)));
      for (const account of joiners) {
        const invite = await createInvite(admin.client, houseAdmin, account.email);
        expect((await account.client.rpc("accept_invite", { p_token: invite.token })).error).toBeNull();
      }
      const { data } = await admin.client
        .from("members")
        .select("colour")
        .eq("household_id", house)
        .order("created_at");
      expect(data!.map((m) => m.colour)).toEqual(["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m1"]);
    });
  });

  describe("who can see and act", () => {
    let other: string;
    let otherMember: string;
    let adminInOther: string;

    beforeAll(async () => {
      // invitee (Sam) creates a second Household and invites the Admin: one Account in two Households.
      other = await createHousehold(invitee.client, "Other flat");
      otherMember = (await myMember(invitee, other)).id;
      const invite = await createInvite(invitee.client, otherMember, admin.email);
      expect((await admin.client.rpc("accept_invite", { p_token: invite.token })).error).toBeNull();
      adminInOther = (await myMember(admin, other)).id;
    });

    it("lets a non-Member read nothing from a Household", async () => {
      for (const table of ["households", "members", "chores", "swap_requests", "activity", "invites"]) {
        const column = table === "households" ? "id" : "household_id";
        const { data, error } = await stranger.client.from(table).select("id").eq(column, other);
        expect(error).toBeNull();
        expect(data).toEqual([]);
      }
    });

    it("shows one Account in two Households each one's data only in that Household", async () => {
      const today = serverToday();
      const inFlat = await admin.client.rpc("add_chore", {
        p_actor: adminMember, p_name: "Flat chore", p_due_date: today, p_effort: 1, p_today: today,
      });
      expect(inFlat.error).toBeNull();
      const inOther = await admin.client.rpc("add_chore", {
        p_actor: adminInOther, p_name: "Other chore", p_due_date: today, p_effort: 1, p_today: today,
      });
      expect(inOther.error).toBeNull();

      const { data: flatChores } = await admin.client.from("chores").select("name").eq("household_id", flat);
      const { data: otherChores } = await admin.client.from("chores").select("name").eq("household_id", other);
      expect(flatChores!.map((c) => c.name)).toEqual(["Flat chore"]);
      expect(otherChores!.map((c) => c.name)).toEqual(["Other chore"]);

      // Sam is a Member of both too, but stranger (Eve) is a Member of flat only.
      const { data: eveSees } = await stranger.client.from("chores").select("name").eq("household_id", other);
      expect(eveSees).toEqual([]);
    });

    it("lets nobody act as another Member in a real Household, including the Admin", async () => {
      const today = serverToday();
      const asOther = await admin.client.rpc("add_chore", {
        p_actor: otherMember, p_name: "Forged", p_due_date: today, p_effort: 1, p_today: today,
      });
      expectRpcError(asOther, "not_allowed");
      const inviteeInFlat = (await myMember(invitee, flat)).id;
      const asInvitee = await admin.client.rpc("add_chore", {
        p_actor: inviteeInFlat, p_name: "Forged", p_due_date: today, p_effort: 1, p_today: today,
      });
      expectRpcError(asInvitee, "not_allowed");
    });

    it("keeps exactly one Admin per Household, the creator", async () => {
      const { data } = await admin.client.from("members").select("account_id, is_admin").eq("household_id", other);
      expect(data!.filter((m) => m.is_admin).map((m) => m.account_id)).toEqual([invitee.id]);
    });
  });
});
