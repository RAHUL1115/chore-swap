/**
 * Seam 2: joining a Household through an Invite link, as the Invite page does
 * it (`joinHousehold`), for a person who signs up there and one who signs in.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { joinHousehold } from "@/lib/household/join";
import { adminClient, anonClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

describe("joining through an Invite", () => {
  let admin: TestAccount;
  let flat: string;
  let adminMember: string;
  /** Accounts made through sign-up here, which the helper doesn't know about. */
  const signedUp: string[] = [];

  async function invite(email: string): Promise<string> {
    const { data, error } = await admin.client.rpc("create_invite", { p_actor: adminMember, p_email: email });
    expect(error).toBeNull();
    return (data as { token: string }).token;
  }

  beforeAll(async () => {
    admin = await createTestAccount("Rahul");
    const { data, error } = await admin.client.rpc("create_household", { p_name: "Join Flat" });
    expect(error).toBeNull();
    flat = data as string;
    const { data: me } = await admin.client.from("members").select("id").eq("household_id", flat).single();
    adminMember = me!.id;
  });

  afterAll(async () => {
    const db = adminClient();
    const { error } = await db.from("households").delete().eq("id", flat);
    expect(error).toBeNull();
    for (const id of signedUp) {
      const { error: deleteError } = await db.auth.admin.deleteUser(id);
      expect(deleteError).toBeNull();
    }
    await deleteTestAccounts();
  });

  it("a person who signs up through the link joins the Household and still gets their Demo household", async () => {
    const email = `test+${randomUUID()}@example.test`;
    const token = await invite(email);
    const client = anonClient();
    const { data: auth, error } = await client.auth.signUp({
      email,
      password: `pw-${randomUUID()}`,
      options: { data: { display_name: "Sam" } },
    });
    expect(error).toBeNull();
    signedUp.push(auth.user!.id);

    expect(await joinHousehold(client, token, serverToday())).toEqual({ ok: true, householdId: flat });

    const { data: households } = await client.from("households").select("id, is_demo").order("created_at");
    expect(households!.map((h) => h.is_demo).sort()).toEqual([false, true]);
    const { data: member } = await client
      .from("members")
      .select("display_name, is_admin")
      .eq("household_id", flat)
      .eq("account_id", auth.user!.id)
      .single();
    expect(member).toEqual({ display_name: "Sam", is_admin: false });
  });

  it("a person who signs in joins, and the used link then refuses with a readable reason", async () => {
    const ana = await createTestAccount("Ana");
    const token = await invite(ana.email);
    expect(await joinHousehold(ana.client, token, serverToday())).toEqual({ ok: true, householdId: flat });

    // The person who used the link gets the Household back; anyone else is told it's used.
    expect(await joinHousehold(ana.client, token, serverToday())).toEqual({ ok: true, householdId: flat });
    const eve = await createTestAccount("Eve");
    expect(await joinHousehold(eve.client, token, serverToday())).toMatchObject({ ok: false, code: "invite_used" });
    const { count } = await admin.client
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("household_id", flat)
      .eq("account_id", ana.id);
    expect(count).toBe(1);
  });

  it("refuses an Invite meant for another email, or an expired one, saying why", async () => {
    const eve = await createTestAccount("Eve2");
    const forSomeoneElse = await invite("someone-else@example.test");
    expect(await joinHousehold(eve.client, forSomeoneElse, serverToday())).toEqual({
      ok: false,
      code: "wrong_email",
      message: "This Invite is for a different email. Sign in with the email it was sent to, or ask for a new Invite.",
    });

    const token = await invite(eve.email);
    const { error } = await adminClient()
      .from("invites")
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq("household_id", flat)
      .eq("email", eve.email.toLowerCase())
      .is("cancelled_at", null);
    expect(error).toBeNull();
    expect(await joinHousehold(eve.client, token, serverToday())).toMatchObject({ ok: false, code: "invite_expired" });
  });
});
