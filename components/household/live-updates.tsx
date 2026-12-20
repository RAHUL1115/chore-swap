"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { connectionNotice, initialConnection, nextConnection, reconnectDelay } from "@/lib/live/connection";
import { latestOnly } from "@/lib/live/latest-only";
import { Icon } from "@/components/ui/icons";

/** Re-fetches one screen's data. Resolves to false if the load failed. */
export type Refetch = () => Promise<boolean>;

interface LiveUpdates {
  register: (refetch: Refetch) => () => void;
}

const LiveUpdatesContext = createContext<LiveUpdates | null>(null);

// Activity and notification kinds that change the server-rendered frame.
const FRAME_KINDS = new Set([
  "household_renamed",
  "time_zone_changed",
  "time_zone_set",
  "member_left",
  "member_removed",
  "household_archived",
  "household_restored",
]);

// Coalesce the burst of events one save causes (e.g. chore + activity rows).
const DEBOUNCE_MS = 150;
// supabase.channel() reuses a channel with the same topic, so every
// subscription gets its own topic (React may subscribe again before the old
// channel has finished closing).
let subscriptionCount = 0;

/**
 * Live updates for one Household: a single Realtime subscription on chores,
 * Schedules, unavailable dates, swap requests, activity, Invites, votes, notifications, weekly goals, members and the
 * Household's own row, filtered to the Household. Any change
 * re-fetches every screen that registered with `useLiveRefetch`. Also
 * re-fetches after subscribing, after reconnecting and when the window
 * regains focus (then also checks the Household is still readable, in case
 * a removal was missed), and shows a connection-lost message with Retry. If the
 * channel can't be signed in, it says the connection is lost and tries again
 * with backoff.
 */
export function LiveUpdatesProvider({ householdId, children }: { householdId: string; children: ReactNode }) {
  const router = useRouter();
  const refetchers = useRef(new Set<Refetch>());
  const [connection, dispatch] = useReducer(nextConnection, initialConnection);
  // Bumped to drop the channel and subscribe again (Retry, back online).
  const [attempt, setAttempt] = useState(0);
  // Failed sign-ins in a row, for the backoff before subscribing again.
  const failures = useRef(0);

  const refetchAll = useCallback(async () => {
    const results = await Promise.all([...refetchers.current].map((refetch) => refetch().catch(() => false)));
    dispatch({ type: "refetched", ok: results.every(Boolean) });
  }, []);

  // After a gap (reconnecting, focus, back online) the removal notification
  // may have been missed: if the Household is no longer readable, re-render
  // the frame, which then shows it's gone instead of the cached screens.
  const revalidateAccess = useCallback(async () => {
    const { data, error } = await createClient().from("households").select("id").eq("id", householdId).maybeSingle();
    if (!error && !data) router.refresh();
  }, [householdId, router]);
  const wasDisconnected = useRef(false);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scheduleRefetch = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void refetchAll(), DEBOUNCE_MS);
  }, [refetchAll]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    const supabase = createClient();
    const filter = `household_id=eq.${householdId}`;
    let active = true;
    let channel: RealtimeChannel | null = null;
    let again: ReturnType<typeof setTimeout> | undefined;

    void (async () => {
      // Join with the signed-in session's token. Without it the channel can
      // join as anon before the session is loaded from cookies, and row-level
      // security then hides every change, so a failure here is a lost
      // connection: say so and try again.
      try {
        await supabase.realtime.setAuth();
      } catch {
        if (!active) return;
        dispatch({ type: "disconnected" });
        failures.current += 1;
        again = setTimeout(() => {
          dispatch({ type: "retry" });
          setAttempt((a) => a + 1);
        }, reconnectDelay(failures.current));
        return;
      }
      if (!active) return;
      channel = supabase
        .channel(`household:${householdId}:${++subscriptionCount}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "chores", filter }, scheduleRefetch)
        .on("postgres_changes", { event: "*", schema: "public", table: "swap_requests", filter }, scheduleRefetch)
        .on("postgres_changes", { event: "*", schema: "public", table: "activity", filter }, scheduleRefetch)
        // Each Member reads only the Invites they created, so they get only those.
        .on("postgres_changes", { event: "*", schema: "public", table: "invites", filter }, scheduleRefetch)
        // The Household's own row (its time zone) also comes from the frame.
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "households", filter: `id=eq.${householdId}` },
          () => {
            router.refresh();
            scheduleRefetch();
          },
        )
        // Weekly Schedules and unavailable dates (the Schedules screen). Rotations
        // aren't published (Realtime would send their DELETEs to everyone): they
        // change only with a Schedule or a membership change, both listened to here.
        .on("postgres_changes", { event: "*", schema: "public", table: "schedules", filter }, scheduleRefetch)
        .on("postgres_changes", { event: "*", schema: "public", table: "unavailability", filter }, scheduleRefetch)
        // Votes and their ballots (the Household screen).
        .on("postgres_changes", { event: "*", schema: "public", table: "proposals", filter }, scheduleRefetch)
        .on("postgres_changes", { event: "*", schema: "public", table: "proposal_votes", filter }, scheduleRefetch)
        // Each Account reads only its own notifications, so it gets only those.
        .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter }, scheduleRefetch)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity", filter }, (change) => {
          // The Household's name, time zone and archive state come from the server-rendered frame.
          if (FRAME_KINDS.has((change.new as { kind?: string }).kind ?? "")) router.refresh();
        })
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter }, (change) => {
          // Leaving (in another tab) or being removed: this Account can no longer
          // read the Household, so no other change reaches it. Re-render the
          // frame, which then shows the Household is gone instead of stale data.
          if (FRAME_KINDS.has((change.new as { kind?: string }).kind ?? "")) router.refresh();
        })
        // Weekly goals and their celebrations (the board).
        .on("postgres_changes", { event: "*", schema: "public", table: "household_goals", filter }, scheduleRefetch)
        // Household Pro (from the frame): an upgrade shows for everyone at once.
        .on("postgres_changes", { event: "*", schema: "public", table: "household_entitlements", filter }, () => {
          router.refresh();
          scheduleRefetch();
        })
        // Household Pro purchases: every Member sees one start, stall or finish.
        .on("postgres_changes", { event: "*", schema: "public", table: "pro_orders", filter }, () => router.refresh())
        .on("postgres_changes", { event: "*", schema: "public", table: "members", filter }, () => {
          // The Member list comes from the server-rendered frame.
          router.refresh();
          scheduleRefetch();
        })
        .subscribe((status) => {
          if (!active) return;
          if (status === "SUBSCRIBED") {
            failures.current = 0;
            dispatch({ type: "subscribed" });
            void refetchAll();
            if (wasDisconnected.current) void revalidateAccess();
            wasDisconnected.current = false;
          } else {
            // CHANNEL_ERROR, TIMED_OUT or CLOSED: Realtime retries by itself
            // and reports SUBSCRIBED again once it's back.
            wasDisconnected.current = true;
            dispatch({ type: "disconnected" });
          }
        });
    })();

    return () => {
      active = false;
      clearTimeout(again);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [householdId, attempt, router, scheduleRefetch, refetchAll, revalidateAccess]);

  const retry = useCallback(() => {
    dispatch({ type: "retry" });
    setAttempt((a) => a + 1);
    void refetchAll();
  }, [refetchAll]);

  useEffect(() => {
    const onFocus = () => {
      void refetchAll();
      void revalidateAccess();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void revalidateAccess();
      // A background tab's socket can die quietly: subscribe again if it's gone.
      if (!createClient().realtime.isConnected()) {
        dispatch({ type: "disconnected" });
        setAttempt((a) => a + 1);
      }
      void refetchAll();
    };
    const onOffline = () => dispatch({ type: "offline" });
    const onOnline = () => {
      wasDisconnected.current = true;
      dispatch({ type: "online" });
      setAttempt((a) => a + 1);
      void refetchAll();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [refetchAll, revalidateAccess]);

  const value = useMemo<LiveUpdates>(
    () => ({
      register: (refetch) => {
        refetchers.current.add(refetch);
        return () => void refetchers.current.delete(refetch);
      },
    }),
    [],
  );

  const notice = connectionNotice(connection);
  return (
    <LiveUpdatesContext value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-[68px] z-30 flex justify-center px-3 md:top-20"
      >
        {notice && (
          <div className="pointer-events-auto flex min-h-14 w-full max-w-[min(560px,100%)] items-center gap-3 rounded-lg bg-danger-tint py-1.5 pr-1.5 pl-[18px] text-sm font-semibold text-danger shadow-toast inset-shadow-ring-danger">
            <Icon name="alert" />
            <p className="flex-1">
              {notice.kind === "lost"
                ? "Connection lost. What you see may be out of date, and we'll check again before showing anything as saved."
                : "Reconnecting and checking for changes…"}
            </p>
            {notice.canRetry && (
              <button
                type="button"
                onClick={retry}
                className="min-h-11 flex-none rounded-sm px-3 font-bold text-danger hover:bg-danger/10"
              >
                Try again
              </button>
            )}
          </div>
        )}
      </div>
    </LiveUpdatesContext>
  );
}

/**
 * Registers a screen's re-fetch with live updates. One line per screen:
 * `useLiveRefetch(refetch)`. Keep `refetch` stable (useCallback) and make it
 * resolve to false when the load fails.
 */
export function useLiveRefetch(refetch: Refetch) {
  const live = use(LiveUpdatesContext);
  useEffect(() => live?.register(refetch), [live, refetch]);
}

export type LiveDataState<T> =
  | { status: "loading"; data: null }
  | { status: "error"; data: T | null }
  | { status: "ready"; data: T };

/**
 * Loads a screen's data and keeps it live: runs `load` on mount, whenever
 * `load` or `dataVersion` changes (switching Demo member, Reset demo) and on
 * every live update. Older responses never overwrite newer ones; a failed
 * re-fetch keeps the last good data. Keep `load` stable (useCallback).
 */
export function useLiveData<T>(load: () => Promise<T>, dataVersion: number) {
  const [state, setState] = useState<LiveDataState<T>>({ status: "loading", data: null });
  const [run] = useState(() =>
    latestOnly<T>(
      (data) => setState({ status: "ready", data }),
      () => setState((s) => ({ status: "error", data: s.data })),
    ),
  );
  const refetch = useCallback(() => run(load), [run, load]);

  useEffect(() => {
    // Loading from an effect is the point here: the data lives in the browser's Supabase session.
    void refetch();
  }, [refetch, dataVersion]);
  useLiveRefetch(refetch);

  return { ...state, refetch };
}
