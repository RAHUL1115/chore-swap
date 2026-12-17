/**
 * Seam 2: Realtime on `invites` (spec 2). The Admin's board subscribes to
 * postgres_changes on invites; no change it receives may carry token_hash,
 * which nobody may read (docs/specs/01-database-design.md, "Spec 2 decisions").
 */
import type { RealtimePostgresChangesPayload, SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestAccount, deleteTestAccounts, type TestAccount } from "../helpers/supabase";

type Change = RealtimePostgresChangesPayload<Record<string, unknown>>;

/** Subscribes as the app does, resolving once Realtime is listening to the database (not just joined). */
async function subscribe(client: SupabaseClient, household: string, changes: Change[]) {
  await client.realtime.setAuth();
  await new Promise<void>((resolve, reject) => {
    client
      .channel(`test-invites:${household}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "invites", filter: `household_id=eq.${household}` }, (c) =>
        changes.push(c as Change),
      )
      .on("system", {}, (m: { extension?: string; status?: string }) => {
        if (m.extension === "postgres_changes" && m.status === "ok") resolve();
      })
      .subscribe((status, err) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(err ?? new Error(status));
      });
  });
}

async function waitFor(check: () => boolean, ms = 15_000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out waiting for Realtime changes");
    await new Promise((r) => setTimeout(r, 200));
  }
}

describe("Realtime on invites", () => {
  let admin: TestAccount;
  let household: string;

  beforeAll(async () => {
    admin = await createTestAccount("Rahul");
    const { data, error } = await admin.client.rpc("create_household", { p_name: "Realtime flat" });
    expect(error).toBeNull();
    household = data as string;
  });

  afterAll(async () => {
    await admin.client.removeAllChannels();
    const { error } = await adminClient().from("households").delete().eq("id", household);
    expect(error).toBeNull();
    await deleteTestAccounts();
  });

  it("tells the Admin an Invite was created or cancelled without ever sending token_hash", async () => {
    const changes: Change[] = [];
    await subscribe(admin.client, household, changes);
    const { data: me } = await admin.client
      .from("members").select("id").eq("household_id", household).eq("account_id", admin.id).single();

    const created = await admin.client.rpc("create_invite", { p_actor: me!.id, p_email: "rt@example.test" });
    expect(created.error).toBeNull();
    const { id } = created.data as { id: string };
    expect((await admin.client.rpc("cancel_invite", { p_actor: me!.id, p_invite: id })).error).toBeNull();

    await waitFor(() => changes.some((c) => c.eventType === "UPDATE"));
    const insert = changes.find((c) => c.eventType === "INSERT");
    expect(insert?.new).toMatchObject({ id, email: "rt@example.test" });
    for (const change of changes) {
      expect(change.new ?? {}).not.toHaveProperty("token_hash");
      expect(change.old ?? {}).not.toHaveProperty("token_hash");
      expect(JSON.stringify(change)).not.toContain("token_hash");
    }
  }, 30_000);
});
