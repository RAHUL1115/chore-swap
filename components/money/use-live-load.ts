"use client";

import { useCallback, useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { latestOnly } from "@/lib/live/latest-only";

export type LiveLoadState<T> =
  | { status: "loading"; value: null }
  | { status: "error"; value: T | null }
  | { status: "ready"; value: T };

const DEBOUNCE_MS = 150;
// supabase.channel() reuses a channel with the same topic: every subscription gets its own.
let subscriptionCount = 0;

/**
 * Loads data and keeps it live on its own Realtime channel: `listen` adds the
 * postgres_changes the data depends on (each calling `refresh`), and any of
 * them re-loads after a short debounce. Also re-loads after subscribing, when
 * the window regains focus and whenever `load` or `reloadKey` changes. Older
 * responses never overwrite newer ones; a failed re-load keeps the last good
 * value. Keep `load` and `listen` stable (useCallback).
 */
export function useLiveLoad<T>(
  topic: string,
  load: () => Promise<T>,
  listen: (channel: RealtimeChannel, refresh: () => void) => RealtimeChannel,
  reloadKey?: unknown,
) {
  const [state, setState] = useState<LiveLoadState<T>>({ status: "loading", value: null });
  const [run] = useState(() =>
    latestOnly<T>(
      (value) => setState({ status: "ready", value }),
      () => setState((s) => ({ status: "error", value: s.value })),
    ),
  );
  const refetch = useCallback(() => run(load), [run, load]);

  useEffect(() => {
    // Loading from an effect is the point here: the data lives in the browser's Supabase session.
    void refetch();
  }, [refetch, reloadKey]);

  useEffect(() => {
    const supabase = createClient();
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
        return; // focus and the next save still re-load
      }
      if (!active) return;
      channel = listen(supabase.channel(`${topic}:${++subscriptionCount}`), schedule).subscribe((status) => {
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
  }, [topic, listen, refetch]);

  return { ...state, refetch };
}
