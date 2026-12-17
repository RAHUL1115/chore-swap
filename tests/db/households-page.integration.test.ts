/**
 * Seam 2: what the Households page reads (spec 2, S2-T2) — every Household the
 * signed-in person can see, its Member count, whether they are its Admin and,
 * for the Admin, its pending Invites — through supabase-js as signed-in test Accounts.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { loadHouseholds } from "@/lib/household/load-households";
import { adminClient, createTestAccount, deleteTestAccounts, type TestAccount } from "../helpers/supabase";

/** The Households page's query (app/households/page.tsx). */
async function households(account: TestAccount) {
  const listing = await loadHouseholds(account.client as SupabaseClient<Database>, account.id, new Date());
  expect(listing).not.toBeNull();
  return listing!;
}

describe("the Households page", () => {
  const created: string[] = [];
  let admin: TestAccount;
  let joiner: TestAccount;
  let flat: string;

  beforeAll(async () => {
    admin = await createTestAccount("Rahul");
    joiner = await createTestAccount("Sam");
    const { data, error } = await admin.client.rpc("create_household", { p_name: "Flat 7" });
    expect(error).toBeNull();
    flat = data as string;
    created.push(flat);
  });

  afterAll(async () => {
    if (created.length) {
      const { error } = await adminClient().from("households").delete().in("id", created);
      expect(error).toBeNull();
    }
    await deleteTestAccounts();
  });

  it("lists a new Household for its creator with one Member and the Admin mark", async () => {
    expect((await households(admin)).find((h) => h.id === flat)).toEqual({
      id: flat,
      name: "Flat 7",
      isDemo: false,
      memberCount: 1,
      isAdmin: true,
      pendingInviteCount: 0,
    });
  });

  it("doesn't list it for someone who isn't a Member", async () => {
    expect((await households(joiner)).map((h) => h.id)).not.toContain(flat);
  });

  it("counts every Member but marks only the Admin, once someone joins", async () => {
    const { data: me } = await admin.client
      .from("members")
      .select("id")
      .eq("household_id", flat)
      .eq("account_id", admin.id)
      .single();
    const invite = await admin.client.rpc("create_invite", { p_actor: me!.id, p_email: joiner.email });
    expect(invite.error).toBeNull();
    const accepted = await joiner.client.rpc("accept_invite", { p_token: (invite.data as { token: string }).token });
    expect(accepted.error).toBeNull();

    expect((await households(admin)).find((h) => h.id === flat)).toMatchObject({ memberCount: 2, isAdmin: true });
    expect((await households(joiner)).find((h) => h.id === flat)).toMatchObject({ memberCount: 2, isAdmin: false });
  });

  it("counts the Admin's pending Invites: not used, cancelled or expired; nobody else sees any", async () => {
    const { data: me } = await admin.client
      .from("members")
      .select("id")
      .eq("household_id", flat)
      .eq("account_id", admin.id)
      .single();
    const invite = (email: string) => admin.client.rpc("create_invite", { p_actor: me!.id, p_email: email });
    const before = (await households(admin)).find((h) => h.id === flat)!.pendingInviteCount;

    expect((await invite("pending-1@example.test")).error).toBeNull();
    expect((await invite("pending-2@example.test")).error).toBeNull();
    const cancelled = await invite("pending-cancelled@example.test");
    await admin.client.rpc("cancel_invite", { p_actor: me!.id, p_invite: (cancelled.data as { id: string }).id });
    const expired = await invite("pending-expired@example.test");
    await adminClient()
      .from("invites")
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq("id", (expired.data as { id: string }).id);

    expect((await households(admin)).find((h) => h.id === flat)!.pendingInviteCount).toBe(before + 2);
    expect((await households(joiner)).find((h) => h.id === flat)!.pendingInviteCount).toBe(0);
  });
});
