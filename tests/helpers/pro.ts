/**
 * Test-only fixture for Household Pro (spec 5): grant or revoke a Household's
 * entitlement directly with the secret key, without a purchase. Rows it
 * writes are marked `source = 'test_fixture'`, and revoking removes only
 * those, so a purchased entitlement is never touched. The app has no way to
 * do either: users can't write household_entitlements.
 */
import { adminClient } from "./supabase";

/** Unlocks Household Pro for a real Household. Fails for a Demo household or one that already has Pro. */
export async function grantPro(householdId: string): Promise<void> {
  const { error } = await adminClient()
    .from("household_entitlements")
    .insert({ household_id: householdId, source: "test_fixture" });
  if (error) throw new Error(`grantPro failed: ${error.message}`);
}

/** Removes a Pro entitlement this fixture granted. */
export async function revokePro(householdId: string): Promise<void> {
  const { error } = await adminClient()
    .from("household_entitlements")
    .delete()
    .eq("household_id", householdId)
    .eq("source", "test_fixture");
  if (error) throw new Error(`revokePro failed: ${error.message}`);
}
