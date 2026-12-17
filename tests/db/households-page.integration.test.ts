/**
 * Seam 2: what the Households page reads (spec 2, S2-T2) — every Household the
 * signed-in person can see, its Member count and whether they are its Admin —
 * through supabase-js as signed-in test Accounts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestAccount, deleteTestAccounts, type TestAccount } from "../helpers/supabase";

/** The Households page's query (app/households/page.tsx). */
async function households(account: TestAccount) {
  const { data, error } = await account.client
    .from("households")
    .select("id, name, is_demo, members(count), mine:members(is_admin)")
    .eq("mine.account_id", account.id)
    .order("created_at");
  expect(error).toBeNull();
  return data!.map((h) => ({
    id: h.id,
    name: h.name,
    isDemo: h.is_demo,
    memberCount: h.members[0]?.count ?? 0,
    isAdmin: h.mine.some((m: { is_admin: boolean }) => m.is_admin),
  }));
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
});
