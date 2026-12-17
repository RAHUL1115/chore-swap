/**
 * Integration test harness (Seam 2): throwaway Accounts created with the
 * secret key, and supabase-js clients signed in as them. Tests only ever work
 * in these Accounts' own data; deleting an Account removes its Demo household
 * (owner foreign key cascades).
 */
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}: load .env.local first`);
  return value;
}

const url = () => env("NEXT_PUBLIC_SUPABASE_URL");
const publishableKey = () => env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

/** Bypasses row-level security. Tests use it only to arrange or inspect their own Accounts' data. */
export function adminClient(): SupabaseClient {
  return createClient(url(), env("SUPABASE_SECRET_KEY"), noSession);
}

/** A signed-out visitor. */
export function anonClient(): SupabaseClient {
  return createClient(url(), publishableKey(), noSession);
}

export interface TestAccount {
  id: string;
  email: string;
  displayName: string;
  client: SupabaseClient;
  /** A second, independent client signed in as the same Account (two tabs). */
  newClient: () => Promise<SupabaseClient>;
}

const created: string[] = [];

/** Creates a confirmed Account and returns a client signed in as it. */
export async function createTestAccount(displayName = "Tester"): Promise<TestAccount> {
  const email = `test+${randomUUID()}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: displayName },
  });
  if (error || !data.user) throw error ?? new Error("createUser returned no user");
  created.push(data.user.id);

  const newClient = async () => {
    const client = createClient(url(), publishableKey(), noSession);
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error) throw signIn.error;
    return client;
  };
  return { id: data.user.id, email, displayName, client: await newClient(), newClient };
}

/** Deletes every Account this run created (and, by cascade, their Demo households). */
export async function deleteTestAccounts(): Promise<void> {
  const admin = adminClient();
  while (created.length) {
    const id = created.pop()!;
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) throw error;
  }
}

/** The server's date (UTC), which `p_today` must be within one day of. */
export function serverToday(): string {
  return new Date().toISOString().slice(0, 10);
}
