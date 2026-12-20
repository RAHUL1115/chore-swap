"use client";

import { createContext, use, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { pickActingMember, type HouseholdMember } from "@/lib/household/acting-member";
import { browserStore, rememberHousehold } from "@/lib/household/last-used";

export type { HouseholdMember } from "@/lib/household/acting-member";

export interface HouseholdSummary {
  id: string;
  name: string;
  isDemo: boolean;
  /** The shared IANA time zone of a real Household's calendar; null until chosen (UTC meanwhile). */
  timeZone: string | null;
  /** When the Household was archived (paused); null while active. */
  archivedAt?: string | null;
  /**
   * Household Pro features are open here (always in a Demo household). For
   * what the screen shows only: every paid action is checked again by the
   * server and the database.
   */
  pro?: boolean;
}

export interface ActingMemberValue {
  household: HouseholdSummary;
  /** The signed-in Account. */
  accountId: string;
  /** Every Member of the Household, in display order. */
  members: readonly HouseholdMember[];
  /** Who this tab acts as: pass `member.id` as `p_actor` to every writing function. */
  member: HouseholdMember | null;
  /** True in a Demo household, where "Viewing as" can switch Demo member. */
  canSwitch: boolean;
  /** Demo household only: act as another Demo member in this tab. */
  setMemberId: (memberId: string) => void;
  /**
   * Bumps after switching Demo member or resetting the demo. Put it in the
   * dependencies of any effect that loads Household data, so it re-fetches.
   */
  dataVersion: number;
  /** Ask every loader to re-fetch (e.g. after Reset demo). */
  refetchAll: () => void;
}

const ActingMemberContext = createContext<ActingMemberValue | null>(null);

// "Viewing as" belongs to the browser tab: sessionStorage is per tab, and a
// same-tab event tells subscribers it changed (the storage event only fires
// in other documents).
const CHANGE_EVENT = "chore-swap:viewing-as";
const storageKey = (householdId: string) => `chore-swap:viewing-as:${householdId}`;

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

function readChoice(householdId: string): string | null {
  try {
    return window.sessionStorage.getItem(storageKey(householdId));
  } catch {
    return null; // storage blocked: fall back to the default Demo member
  }
}

function writeChoice(householdId: string, memberId: string) {
  try {
    window.sessionStorage.setItem(storageKey(householdId), memberId);
  } catch {
    // storage blocked: the choice lasts until reload
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function ActingMemberProvider({
  household,
  members,
  accountId,
  children,
}: {
  household: HouseholdSummary;
  members: readonly HouseholdMember[];
  accountId: string;
  children: ReactNode;
}) {
  const storedId = useSyncExternalStore(
    subscribe,
    () => readChoice(household.id),
    () => null,
  );
  // If storage is blocked, keep the choice in memory for this page.
  const [memoryId, setMemoryId] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);

  const member = pickActingMember({
    isDemo: household.isDemo,
    members,
    accountId,
    chosenId: memoryId ?? storedId,
  });

  const setMemberId = useCallback(
    (memberId: string) => {
      if (!household.isDemo) return;
      writeChoice(household.id, memberId);
      setMemoryId(memberId);
      setDataVersion((v) => v + 1);
    },
    [household.id, household.isDemo],
  );
  const refetchAll = useCallback(() => setDataVersion((v) => v + 1), []);

  // Sign-in lands on the Household used last in this browser (/start).
  useEffect(() => {
    rememberHousehold(browserStore, accountId, household.id);
  }, [accountId, household.id]);

  const value = useMemo<ActingMemberValue>(
    () => ({
      household,
      accountId,
      members,
      member,
      canSwitch: household.isDemo,
      setMemberId,
      dataVersion,
      refetchAll,
    }),
    [household, accountId, members, member, setMemberId, dataVersion, refetchAll],
  );

  return <ActingMemberContext value={value}>{children}</ActingMemberContext>;
}

/** The Household on screen and the Member this tab acts as. Use inside a Household page. */
export function useActingMember(): ActingMemberValue {
  const value = use(ActingMemberContext);
  if (!value) throw new Error("useActingMember must be used inside a Household page");
  return value;
}
