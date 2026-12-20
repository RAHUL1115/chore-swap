"use client";

import { useCallback } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { hasErrorCode } from "@/lib/errors/codes";
import { readFormerHousehold, type FormerHousehold } from "@/lib/money/former";
import { loadMoney, type MoneyData } from "@/lib/money/load";
import { useLiveLoad, type LiveLoadState } from "./use-live-load";

export type FormerMoney = { household: FormerHousehold; data: MoneyData } | "settled";

export type FormerMoneyState = LiveLoadState<FormerMoney>;

async function loadFormerMoney(householdId: string): Promise<FormerMoney> {
  const client = createClient();
  const frame = await client.rpc("former_household", { p_household: householdId });
  if (frame.error) {
    // Nothing open any more (or never theirs): the limited view has ended.
    if (hasErrorCode(frame.error, "not_allowed")) return "settled";
    throw frame.error;
  }
  const household = readFormerHousehold(frame.data);
  return { household, data: await loadMoney(client, householdId, { currency: household.currency }) };
}

/**
 * A Former Member's open items in one Household, kept live. Row-level
 * security sends them changes only to their own open items; their money
 * signal and notifications (by Account) cover the rest, e.g. the counterparty
 * confirming the last repayment or reversing the last expense, after which
 * nothing is readable any more.
 */
export function useFormerMoney(householdId: string, accountId: string) {
  const load = useCallback(() => loadFormerMoney(householdId), [householdId]);
  const listen = useCallback(
    (channel: RealtimeChannel, refresh: () => void) => {
      const filter = `household_id=eq.${householdId}`;
      const mine = `account_id=eq.${accountId}`;
      return (
        channel
          .on("postgres_changes", { event: "*", schema: "public", table: "expenses", filter }, refresh)
          .on("postgres_changes", { event: "*", schema: "public", table: "settlements", filter }, refresh)
          .on("postgres_changes", { event: "*", schema: "public", table: "disputes", filter }, refresh)
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: mine }, refresh)
          // Touched whenever something they're part of changes, even a change they
          // can no longer read (e.g. the Payer reversing the last item they owed).
          .on("postgres_changes", { event: "*", schema: "public", table: "money_signals", filter: mine }, refresh)
      );
    },
    [householdId, accountId],
  );
  return useLiveLoad<FormerMoney>(`settle:${householdId}`, load, listen);
}
