import type { KeyValueStore } from "@/lib/household/last-used";

/**
 * Upgrade prompts (story 3): a free Household's Members see a short note
 * where Pro would help, and can dismiss it. A dismissal is remembered in this
 * browser per Account, Household and prompt, so two people sharing a browser
 * each decide for themselves.
 */

export type UpgradePromptId = "schedules" | "money" | "household" | "goal" | "badges";

/** Only a free, active, real Household can upgrade, so only it is shown a prompt. */
export function showsUpgradePrompt(household: { pro?: boolean; isDemo: boolean; archivedAt?: string | null }): boolean {
  return !household.pro && !household.isDemo && !household.archivedAt;
}

const key = (accountId: string, householdId: string, prompt: UpgradePromptId) =>
  `chore-swap:pro-prompt:${accountId}:${householdId}:${prompt}`;

export function dismissUpgradePrompt(
  store: KeyValueStore,
  accountId: string,
  householdId: string,
  prompt: UpgradePromptId,
): void {
  try {
    store.setItem(key(accountId, householdId, prompt), "dismissed");
  } catch {
    // storage blocked: it stays hidden for this page view only
  }
}

/** True once dismissed, and whenever storage can't be read (better no prompt than one that can't go away). */
export function upgradePromptDismissed(
  store: KeyValueStore,
  accountId: string,
  householdId: string,
  prompt: UpgradePromptId,
): boolean {
  try {
    return store.getItem(key(accountId, householdId, prompt)) !== null;
  } catch {
    return true;
  }
}
