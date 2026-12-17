"use client";

import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { useLiveRefetch } from "@/components/household/live-updates";
import { REQUEST_COLUMNS, needsReplyCount, requestFromRow, type SwapRequestView } from "@/lib/requests";
import { addDays, weekStart, type Effort, type RuleChore } from "@/lib/rules";

export interface RequestsData {
  /** Every Swap request in the Household, newest first. */
  requests: SwapRequestView[];
  /** Non-deleted Chores in the weeks of pending requests, for their current before/after totals. */
  chores: RuleChore[];
}

export interface RequestsValue {
  status: "loading" | "ready" | "error";
  data: RequestsData | null;
  /** Pending requests waiting for the acting Member (the nav's count). */
  needsReply: number;
  /**
   * Re-load every request in the Household. Runs on mount, on navigation and
   * whenever the acting Member or demo changes; call it after any swap action or from live
   * updates. Older responses never overwrite newer ones. Resolves with the new
   * requests, or null if loading failed (the last good data stays).
   */
  refetchRequests: () => Promise<SwapRequestView[] | null>;
}

const RequestsContext = createContext<RequestsValue | null>(null);

async function load(householdId: string): Promise<RequestsData> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("swap_requests")
    .select(REQUEST_COLUMNS)
    .eq("household_id", householdId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  const requests = data.map(requestFromRow);

  const weeks = requests.filter((r) => r.status === "pending").map((r) => weekStart(r.offered.dueDate)).sort();
  let chores: RuleChore[] = [];
  if (weeks.length) {
    const found = await supabase
      .from("chores")
      .select("id, name, due_date, effort, assignee_id, done")
      .eq("household_id", householdId)
      .is("deleted_at", null)
      .gte("due_date", weeks[0])
      .lte("due_date", addDays(weeks[weeks.length - 1], 6));
    if (found.error) throw found.error;
    chores = found.data.map((c) => ({
      id: c.id,
      name: c.name,
      dueDate: c.due_date,
      effort: c.effort as Effort,
      assigneeId: c.assignee_id,
      done: c.done,
      deleted: false,
    }));
  }
  return { requests, chores };
}

/** Loads the Household's Swap requests once for the whole app frame (nav count and Requests). */
export function RequestsProvider({ children }: { children: ReactNode }) {
  const { household, member, dataVersion } = useActingMember();
  const [state, setState] = useState<{ status: RequestsValue["status"]; data: RequestsData | null }>({
    status: "loading",
    data: null,
  });
  const latest = useRef(0);
  // Moving between Board, Requests and Activity re-fetches too, so a change made
  // on another screen (e.g. completing a Chore cancels its request) shows up.
  const pathname = usePathname();

  const refetchRequests = useCallback(async () => {
    const call = ++latest.current;
    try {
      const data = await load(household.id);
      if (call === latest.current) setState({ status: "ready", data });
      return data.requests;
    } catch {
      if (call === latest.current) setState((s) => ({ status: "error", data: s.data }));
      return null;
    }
  }, [household.id]);

  useEffect(() => {
    // The data lives in the browser's Supabase session, so it loads from an effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refetchRequests();
  }, [refetchRequests, dataVersion, pathname]);

  // Live updates (Realtime, focus, reconnect) re-fetch requests too.
  const liveRefetch = useCallback(async () => (await refetchRequests()) !== null, [refetchRequests]);
  useLiveRefetch(liveRefetch);

  const memberId = member?.id ?? null;
  const value = useMemo<RequestsValue>(
    () => ({
      ...state,
      needsReply: state.data ? needsReplyCount(state.data.requests, memberId) : 0,
      refetchRequests,
    }),
    [state, memberId, refetchRequests],
  );
  return <RequestsContext value={value}>{children}</RequestsContext>;
}

/** The Household's Swap requests and `refetchRequests`. Use inside a Household page. */
export function useRequests(): RequestsValue {
  const value = use(RequestsContext);
  if (!value) throw new Error("useRequests must be used inside RequestsProvider");
  return value;
}
