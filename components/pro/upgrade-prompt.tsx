"use client";

import Link from "next/link";
import { useCallback, useSyncExternalStore } from "react";
import { useActingMember } from "@/components/household/acting-member";
import { Icon } from "@/components/ui/icons";
import { iconButton } from "@/components/ui/styles";
import { browserStore } from "@/lib/household/last-used";
import { dismissUpgradePrompt, showsUpgradePrompt, upgradePromptDismissed, type UpgradePromptId } from "@/lib/pro/prompts";

// A same-tab event: the storage event only reaches other documents.
const CHANGE_EVENT = "chore-swap:pro-prompt";

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * A dismissible note in a free Household pointing at Household Pro (story 3).
 * Hidden in Pro, Demo and archived Households, and once dismissed. It only
 * informs: paid actions are refused by the server and the database, whatever
 * this shows.
 */
export function UpgradePrompt({ id, children }: { id: UpgradePromptId; children: React.ReactNode }) {
  const { household, accountId } = useActingMember();
  const dismissed = useSyncExternalStore(
    subscribe,
    () => upgradePromptDismissed(browserStore, accountId, household.id, id),
    // Server render: hidden until the browser says otherwise, so a dismissed prompt never flashes.
    () => true,
  );
  const dismiss = useCallback(() => {
    dismissUpgradePrompt(browserStore, accountId, household.id, id);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [accountId, household.id, id]);

  if (dismissed || !showsUpgradePrompt(household)) return null;
  return (
    <aside aria-label="Household Pro" className="flex items-start gap-3 rounded-lg bg-lavender py-2 pr-1 pl-4 text-sm">
      <p className="flex-1 py-2">
        {children}{" "}
        <Link href={`/h/${household.id}/pro`} className="font-semibold text-info underline underline-offset-2">
          Compare Free and Pro
        </Link>
      </p>
      <button type="button" className={iconButton} onClick={dismiss} aria-label="Dismiss">
        <Icon name="x" />
      </button>
    </aside>
  );
}
