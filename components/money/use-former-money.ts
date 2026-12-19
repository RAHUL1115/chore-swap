"use client";

import { useCallback, useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { latestOnly } from "@/lib/live/latest-only";
import { readFormerHousehold, type FormerHousehold } from "@/lib/money/former";
import { loadMoney, type MoneyData } from "@/lib/money/load";

export type FormerMoney = { household: FormerHousehold; data: MoneyData } | "settled";

export type FormerMoneyState =
  | { status: "loading"; value: null }
  | { status: "error"; value: FormerMoney | null }
  | { status: "ready"; value: FormerMoney };

const DEBOUNCE_MS = 150;
let subscriptionCount = 0;

async function loadFormerMoney(householdId: string): Promise<FormerMoney> {
  const client = createClient();
  const frame = await client.rpc("former_household", { p_household: householdId });
  if (frame.error) {
    // Nothing open any more (or never theirs): the limited view has ended.
    if (frame.error.message === "not_allowed") return "settled";
    throw frame.error;
  }
  const household = readFormerHousehold(frame.data);
  return { household, data: await loadMoney(client, householdId, { currency: household.currency }) };
}

/**
 * A Former Member's open items in one Household, kept live. Row-level
 * security sends them changes only to their own open items; their
 * notifications (by Account) cover the rest, e.g. the counterparty confirming
 * the last repayment, after which nothing is readable any more.
 */
export function useFormerMoney(householdId: string, accountId: string) {
  const [state, setState] = useState<FormerMoneyState>({ status: "loading", value: null });
  const [run] = useState(() =>
    latestOnly<FormerMoney>(
      (value) => setState({ status: "ready", value }),
      () => setState((s) => ({ status: "error", value: s.value })),
    ),
  );
  const refetch = useCallback(() => run(() => loadFormerMoney(householdId)), [run, householdId]);

  useEffect(() => {
    // Loading from an effect is the point here: the data lives in the browser's Supabase session.
    void refetch();
  }, [refetch]);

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
        return;
      }
      if (!active) return;
      channel = supabase
        .channel(`settle:${householdId}:${++subscriptionCount}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "expenses", filter }, schedule)
        .on("postgres_changes", { event: "*", schema: "public", table: "settlements", filter }, schedule)
        .on("postgres_changes", { event: "*", schema: "public", table: "disputes", filter }, schedule)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "notifications", filter: `account_id=eq.${accountId}` },
          schedule,
        )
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
  }, [householdId, accountId, refetch]);

  return { ...state, refetch };
}
