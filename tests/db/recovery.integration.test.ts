import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { readRecoveryLink, recoveryRequestOutcome, verifyRecoveryLink } from "@/lib/auth/recovery";
import { adminClient, anonClient, createTestAccount, deleteTestAccounts } from "../helpers/supabase";

afterAll(deleteTestAccounts);

/** A browser-like visitor: the PKCE flow the app's Supabase clients use. */
function visitor() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, flowType: "pkce" },
  });
}

/**
 * The controlled mailbox: Supabase generates the recovery email's link without
 * sending it, and the test opens it as the email's recipient would.
 */
async function recoveryEmail(email: string, redirectTo?: string) {
  const { data, error } = await adminClient().auth.admin.generateLink({
    type: "recovery",
    email,
    options: redirectTo ? { redirectTo } : {},
  });
  if (error) throw error;
  return data.properties;
}

/** The callback's query string for a token-hash recovery link. */
const callbackFor = (tokenHash: string) =>
  readRecoveryLink(new URLSearchParams({ token_hash: tokenHash, type: "recovery" }));

describe("requesting a recovery link", () => {
  it("acknowledges known and unknown addresses the same way", async () => {
    const ana = await createTestAccount("Ana");
    const known = await visitor().auth.resetPasswordForEmail(ana.email);
    const unknown = await visitor().auth.resetPasswordForEmail(`nobody+${randomUUID()}@example.test`);

    expect(recoveryRequestOutcome(known.error)).toBe("sent");
    expect(recoveryRequestOutcome(unknown.error)).toBe("sent");
  });
});

describe("opening a recovery link", () => {
  it("signs in only the requesting Account, whose new password then works", async () => {
    const ana = await createTestAccount("Ana");
    const ben = await createTestAccount("Ben");
    const mail = await recoveryEmail(ana.email);

    const browser = anonClient();
    const result = await verifyRecoveryLink(browser, callbackFor(mail.hashed_token));
    expect(result).toEqual({ ok: true, userId: ana.id });

    const fresh = `recovered-${randomUUID()}`;
    expect((await browser.auth.updateUser({ password: fresh })).error).toBeNull();
    expect((await anonClient().auth.signInWithPassword({ email: ana.email, password: fresh })).error).toBeNull();

    // Ben is untouched: his password still works and Ana's new one doesn't.
    await expect(ben.newClient()).resolves.toBeDefined();
    const benWithAnas = await anonClient().auth.signInWithPassword({ email: ben.email, password: fresh });
    expect(benWithAnas.error?.code).toBe("invalid_credentials");
  });

  it("refuses a link opened a second time", async () => {
    const ana = await createTestAccount("Ana");
    const mail = await recoveryEmail(ana.email);
    expect((await verifyRecoveryLink(anonClient(), callbackFor(mail.hashed_token))).ok).toBe(true);

    const replay = anonClient();
    expect(await verifyRecoveryLink(replay, callbackFor(mail.hashed_token))).toEqual({ ok: false });
    expect((await replay.auth.getSession()).data.session).toBeNull();
  });

  it("refuses a link replaced by a newer request", async () => {
    const ana = await createTestAccount("Ana");
    const older = await recoveryEmail(ana.email);
    await recoveryEmail(ana.email);

    expect(await verifyRecoveryLink(anonClient(), callbackFor(older.hashed_token))).toEqual({ ok: false });
  });

  it("refuses malformed links and codes", async () => {
    expect(await verifyRecoveryLink(anonClient(), callbackFor("not-a-real-token"))).toEqual({ ok: false });
    expect(await verifyRecoveryLink(visitor(), { kind: "code", code: randomUUID() })).toEqual({ ok: false });
    expect(await verifyRecoveryLink(anonClient(), { kind: "invalid" })).toEqual({ ok: false });
  });

  it("never lands on a destination outside the configured site", async () => {
    const ana = await createTestAccount("Ana");
    const mail = await recoveryEmail(ana.email, "https://evil.example/steal");
    const landing = new URL(new URL(mail.action_link).searchParams.get("redirect_to")!);
    expect(landing.hostname).not.toBe("evil.example");
  });
});
