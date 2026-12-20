/**
 * Seam 2: Household Pro entitlement (spec 5, S5-T1), through supabase-js as
 * signed-in test Accounts. Pro belongs to the Household; current membership
 * decides who can use it. Every paid action checks active membership, the
 * Household's state and its entitlement in the database, so a forged browser
 * flag unlocks nothing.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: Household Pro entitlement").
 */
import { afterAll, describe, expect, it } from "vitest";
import { adminClient, anonClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";
import { grantPro, revokePro } from "../helpers/pro";
import { getHouseholdPro, requireHouseholdPro } from "@/lib/pro/server";

const createdHouseholds: string[] = [];

interface Housemate {
  account: TestAccount;
  member: string;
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

async function join(household: string, inviter: Housemate, account: TestAccount): Promise<Housemate> {
  const invite = await inviter.account.client.rpc("create_invite", { p_actor: inviter.member, p_email: account.email });
  expect(invite.error).toBeNull();
  const joined = await account.client.rpc("accept_invite", { p_token: (invite.data as { token: string }).token });
  expect(joined.error).toBeNull();
  return { account, member: await memberId(account, household) };
}

// One Account per person, reused across Households, to stay within Auth's rate limits.
const pool = new Map<string, TestAccount>();
async function person(name: string): Promise<TestAccount> {
  if (!pool.has(name)) pool.set(name, await createTestAccount(name));
  return pool.get(name)!;
}

async function household(name: string, names: string[]): Promise<{ id: string; people: Housemate[] }> {
  const accounts: TestAccount[] = [];
  for (const n of names) accounts.push(await person(n));
  const { data: id, error } = await accounts[0].client.rpc("create_household", { p_name: name });
  expect(error).toBeNull();
  createdHouseholds.push(id as string);
  const people: Housemate[] = [{ account: accounts[0], member: await memberId(accounts[0], id as string) }];
  for (const account of accounts.slice(1)) people.push(await join(id as string, people[0], account));
  return { id: id as string, people };
}

function expectRpcError(result: { error: { message: string } | null }, code: string) {
  expect(result.error?.message).toBe(code);
}

async function status(who: Housemate, household: string) {
  return who.account.client.rpc("household_pro_status", { p_household: household });
}

async function access(who: Housemate) {
  return who.account.client.rpc("check_pro_access", { p_actor: who.member });
}

afterAll(async () => {
  if (createdHouseholds.length) await adminClient().from("households").delete().in("id", createdHouseholds);
  await deleteTestAccounts();
});

describe("Household Pro status", () => {
  it("a free INR Household can start checkout and has no Pro", async () => {
    const h = await household("Free flat", ["Asha"]);
    const { data, error } = await status(h.people[0], h.id);
    expect(error).toBeNull();
    expect(data).toEqual({ pro: false, granted_at: null, checkout: "available" });
    expectRpcError(await access(h.people[0]), "pro_required");
  });

  it("an upgraded Household has Pro for every current Member and can't buy it again", async () => {
    const h = await household("Pro flat", ["Asha", "Bo"]);
    await grantPro(h.id);
    for (const who of h.people) {
      const { data, error } = await status(who, h.id);
      expect(error).toBeNull();
      expect(data).toMatchObject({ pro: true, checkout: "already_pro" });
      expect(typeof (data as { granted_at: unknown }).granted_at).toBe("string");
      expect((await access(who)).data).toEqual({ household_id: h.id });
    }
    await revokePro(h.id);
    expectRpcError(await access(h.people[1]), "pro_required");
  });

  it("a non-INR Household is told checkout is unavailable, and its currency is left alone", async () => {
    const h = await household("Euro flat", ["Asha"]);
    expect((await adminClient().from("households").update({ currency: "EUR" }).eq("id", h.id)).error).toBeNull();
    expect((await status(h.people[0], h.id)).data).toEqual({ pro: false, granted_at: null, checkout: "not_inr" });
    const { data } = await adminClient().from("households").select("currency").eq("id", h.id).single();
    expect(data!.currency).toBe("EUR");
  });

  it("Pro survives a later currency change", async () => {
    const h = await household("Moving flat", ["Asha"]);
    await grantPro(h.id);
    expect((await adminClient().from("households").update({ currency: "EUR" }).eq("id", h.id)).error).toBeNull();
    expect((await status(h.people[0], h.id)).data).toMatchObject({ pro: true, checkout: "already_pro" });
    expect((await access(h.people[0])).error).toBeNull();
  });

  it("nobody outside the Household, and no signed-out visitor, can read its status", async () => {
    const h = await household("Private flat", ["Asha"]);
    const stranger = { account: await person("Stranger"), member: h.people[0].member };
    expectRpcError(await status(stranger, h.id), "not_allowed");
    expectRpcError(await access(stranger), "not_allowed");
    const anon = anonClient();
    expect((await anon.rpc("household_pro_status", { p_household: h.id })).error).not.toBeNull();
  });
});

describe("Pro belongs to the Household, membership decides who uses it", () => {
  it("one Account in two Households has Pro only where the Household bought it", async () => {
    const paid = await household("Paid flat", ["Asha", "Bo"]);
    const free = await household("Free house", ["Bo"]);
    await grantPro(paid.id);
    const boPaid = paid.people[1];
    const boFree = free.people[0];
    expect((await access(boPaid)).data).toEqual({ household_id: paid.id });
    expectRpcError(await access(boFree), "pro_required");
    expect((await status(boFree, free.id)).data).toMatchObject({ pro: false, checkout: "available" });
  });

  it("survives the Payer leaving; a new Member inherits it; a Former Member loses it; archive and restore keep it", async () => {
    const h = await household("Lasting flat", ["Asha", "Bo"]);
    const [asha, bo] = h.people;
    await grantPro(h.id);

    expect((await asha.account.client.rpc("leave_household", { p_actor: asha.member })).error).toBeNull();
    expectRpcError(await access(asha), "not_allowed");
    expectRpcError(await status(asha, h.id), "not_allowed");
    expect((await access(bo)).error).toBeNull();

    const cy = await join(h.id, bo, await person("Cy"));
    expect((await access(cy)).data).toEqual({ household_id: h.id });
    // Inheriting access brings no share of the upgrade's cost.
    const { data: debts } = await adminClient().from("expense_shares").select("member_id").eq("member_id", cy.member);
    expect(debts).toEqual([]);

    // The last departure archives the Household: Pro stays, paid writes pause.
    expect((await cy.account.client.rpc("leave_household", { p_actor: cy.member })).error).toBeNull();
    expect((await bo.account.client.rpc("leave_household", { p_actor: bo.member })).error).toBeNull();
    const { data: archived } = await adminClient().from("household_entitlements").select("household_id").eq("household_id", h.id);
    expect(archived).toHaveLength(1);

    expect((await bo.account.client.rpc("restore_household", { p_household: h.id })).error).toBeNull();
    expect((await access(bo)).data).toEqual({ household_id: h.id });
    expect((await status(bo, h.id)).data).toMatchObject({ pro: true, checkout: "already_pro" });
  });

  it("an archived Household keeps Pro but refuses paid actions and checkout", async () => {
    const h = await household("Paused flat", ["Asha"]);
    await grantPro(h.id);
    const archivedAt = new Date().toISOString();
    expect((await adminClient().from("households").update({ archived_at: archivedAt }).eq("id", h.id)).error).toBeNull();
    expectRpcError(await access(h.people[0]), "household_archived");
    expect((await status(h.people[0], h.id)).data).toMatchObject({ pro: true, checkout: "archived" });

    const free = await household("Paused free flat", ["Asha"]);
    expect((await adminClient().from("households").update({ archived_at: archivedAt }).eq("id", free.id)).error).toBeNull();
    expect((await status(free.people[0], free.id)).data).toMatchObject({ pro: false, checkout: "archived" });
  });
});

describe("only trusted code grants Pro", () => {
  it("a Member can't write the entitlement directly (forged browser state)", async () => {
    const h = await household("Forged flat", ["Asha"]);
    const client = h.people[0].account.client;
    expect((await client.from("household_entitlements").insert({ household_id: h.id, source: "purchase" })).error).not.toBeNull();
    await grantPro(h.id);
    await client.from("household_entitlements").delete().eq("household_id", h.id);
    await client.from("household_entitlements").update({ source: "purchase" }).eq("household_id", h.id);
    const { data } = await adminClient().from("household_entitlements").select("source").eq("household_id", h.id);
    expect(data).toEqual([{ source: "test_fixture" }]);
  });
});

describe("Demo households", () => {
  it("explore Pro without a real entitlement and can't check out", async () => {
    const owner = await person("Demo owner");
    const { data: demo, error } = await owner.client.rpc("create_my_demo", { p_today: serverToday() });
    expect(error).toBeNull();
    const { data, error: statusError } = await owner.client.rpc("household_pro_status", { p_household: demo });
    expect(statusError).toBeNull();
    expect(data).toEqual({ pro: true, granted_at: null, checkout: "demo" });

    const { data: dev } = await adminClient()
      .from("members")
      .select("id")
      .eq("household_id", demo as string)
      .eq("demo_slot", "dev")
      .single();
    expect((await owner.client.rpc("check_pro_access", { p_actor: dev!.id })).data).toEqual({ household_id: demo });

    await expect(grantPro(demo as string)).rejects.toThrow(/demo_household/);
  });
});

describe("server helpers", () => {
  it("read the Household's Pro status and gate a paid action with the caller's own session", async () => {
    const h = await household("Server flat", ["Asha"]);
    const [asha] = h.people;
    const client = asha.account.client;
    expect(await getHouseholdPro(client, h.id)).toEqual({ pro: false, grantedAt: null, checkout: "available" });
    expect(await requireHouseholdPro(client, asha.member)).toEqual({ ok: false, code: "pro_required" });

    await grantPro(h.id);
    expect(await getHouseholdPro(client, h.id)).toMatchObject({ pro: true, checkout: "already_pro" });
    expect(await requireHouseholdPro(client, asha.member)).toEqual({ ok: true, householdId: h.id });

    // Someone else's session can't borrow this Member, whatever their browser claims.
    const stranger = await person("Stranger");
    expect(await requireHouseholdPro(stranger.client, asha.member)).toEqual({ ok: false, code: "not_allowed" });
    expect(await getHouseholdPro(stranger.client, h.id)).toEqual({ pro: false, grantedAt: null, checkout: "unavailable" });
  });
});
