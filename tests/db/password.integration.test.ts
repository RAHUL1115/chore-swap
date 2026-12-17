import { afterAll, describe, expect, it } from "vitest";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { anonClient, createTestAccount, deleteTestAccounts } from "../helpers/supabase";

afterAll(deleteTestAccounts);

describe("change password (Supabase's own user update)", () => {
  it("changes only the signed-in Account's password, which then signs in", async () => {
    const ana = await createTestAccount("Ana");
    const ben = await createTestAccount("Ben");
    const fresh = "new-password-1234";

    const { error } = await ana.client.auth.updateUser({ password: fresh });
    expect(error).toBeNull();

    const withNew = await anonClient().auth.signInWithPassword({ email: ana.email, password: fresh });
    expect(withNew.error).toBeNull();

    // Ben's Account is untouched: his own password still works, Ana's new one doesn't.
    await expect(ben.newClient()).resolves.toBeDefined();
    const benWithAnas = await anonClient().auth.signInWithPassword({ email: ben.email, password: fresh });
    expect(benWithAnas.error?.code).toBe("invalid_credentials");
  });

  it("refuses the current password with same_password", async () => {
    const ana = await createTestAccount("Ana");
    const fresh = "another-password-1234";
    expect((await ana.client.auth.updateUser({ password: fresh })).error).toBeNull();

    const { error } = await ana.client.auth.updateUser({ password: fresh });
    expect(error?.code).toBe("same_password");
  });

  it("refuses a signed-out visitor", async () => {
    const { error } = await anonClient().auth.updateUser({ password: "whatever-1234" });
    expect(error && isAuthSessionMissingError(error)).toBe(true);
  });
});
