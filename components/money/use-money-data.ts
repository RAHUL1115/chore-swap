"use client";

import { useCallback, useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { latestOnly } from "@/lib/live/latest-only";
import { loadMoney, type MoneyData } from "@/lib/money/load";

export type MoneyState =
  | { status: "loading"; data: null }
  | { status: "error"; data: MoneyData | null }
  | { status: "ready"; data: MoneyData };

const DEBOUNCE_MS = 150;
let subscriptionCount = 0;

/**
 * The money screen's data, kept live on its own Realtime channel (expenses,
 * proposals, consents, repayments and Disputes, filtered to the Household) so financial changes
 * never re-fetch the board, and board changes never re-fetch this. Also
 * re-fetches when the window regains focus. Older responses never overwrite
 * newer ones; a failed re-fetch keeps the last good data.
 */
export function useMoneyData(householdId: string, dataVersion: number) {
  const [state, setState] = useState<MoneyState>({ status: "loading", data: null });
  const [run] = useState(() =>
    latestOnly<MoneyData>(
      (data) => setState({ status: "ready", data }),
      () => setState((s) => ({ status: "error", data: s.data })),
    ),
  );
  const refetch = useCallback(() => run(() => loadMoney(createClient(), householdId)), [run, householdId]);

  useEffect(() => {
    // Loading from an effect is the point here: the data lives in the browser's Supabase session.
    void refetch();
  }, [refetch, dataVersion]);

  useEffect(() => {
    const supabase = createClient();
    const filter = `household_id=eq.${householdId}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void refetch(), DEBOUNCE_MS);
    };
    let active = true;
    let channel: RealtimeChannel | null = null;
    void (async () => {
      try {
        await supabase.realtime.setAuth();
      } catch {
        return; // focus and the next save still re-fetch
      }
      if (!active) return;
      channel = supabase
        .channel(`money:${householdId}:${++subscriptionCount}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "expenses", filter }, schedule)
        .on("postgres_changes", { event: "*", schema: "public", table: "expense_proposals", filter }, schedule)
        .on("postgres_changes", { event: "*", schema: "public", table: "expense_consents", filter }, schedule)
        .on("postgres_changes", { event: "*", schema: "public", table: "settlements", filter }, schedule)
        .on("postgres_changes", { event: "*", schema: "public", table: "disputes", filter }, schedule)
        .subscribe((status) => {
          if (active && status === "SUBSCRIBED") schedule();
        });
    })();
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [householdId, refetch]);

  return { ...state, refetch };
}
