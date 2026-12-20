"use client";

import { useCallback } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { loadMoney, type MoneyData } from "@/lib/money/load";
import { useLiveLoad } from "./use-live-load";

export type MoneyState =
  | { status: "loading"; data: null }
  | { status: "error"; data: MoneyData | null }
  | { status: "ready"; data: MoneyData };

/**
 * The money screen's data, kept live on its own Realtime channel (expenses,
 * proposals, consents, repayments, simplified repayments and Disputes, filtered to the Household) so financial changes
 * never re-fetch the board, and board changes never re-fetch this. Also
 * re-fetches when the window regains focus. Older responses never overwrite
 * newer ones; a failed re-fetch keeps the last good data.
 */
export function useMoneyData(householdId: string, dataVersion: number, expenseLimit?: number, pro = false) {
  const load = useCallback(
    () => loadMoney(createClient(), householdId, { expenseLimit, pro }),
    [householdId, expenseLimit, pro],
  );
  const listen = useCallback(
    (channel: RealtimeChannel, refresh: () => void) => {
      const filter = `household_id=eq.${householdId}`;
      return channel
        .on("postgres_changes", { event: "*", schema: "public", table: "expenses", filter }, refresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "expense_proposals", filter }, refresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "expense_consents", filter }, refresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "settlements", filter }, refresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "simplified_repayments", filter }, refresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "disputes", filter }, refresh);
    },
    [householdId],
  );
  const { status, value, refetch } = useLiveLoad(`money:${householdId}`, load, listen, dataVersion);
  return { status, data: value, refetch } as MoneyState & { refetch: typeof refetch };
}
