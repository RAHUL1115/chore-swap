"use client";

import { useCallback } from "react";
import { useLiveData, type LiveDataState } from "@/components/household/live-updates";
import { createClient } from "@/lib/supabase/client";
import { localToday } from "@/lib/household/today";
import { boardWeeks, type BoardChore, type BoardPendingRequest } from "@/lib/board";
import { addDays, type Effort, type IsoDate } from "@/lib/rules";

export interface BoardData {
  /** The browser's local date when the data was loaded. */
  today: IsoDate;
  /** Non-deleted Chores due in This week or Next week. */
  chores: BoardChore[];
  pendingRequests: BoardPendingRequest[];
}

export type BoardDataState = LiveDataState<BoardData>;

async function load(householdId: string): Promise<BoardData> {
  const supabase = createClient();
  const today = localToday();
  const { thisWeek, nextWeek } = boardWeeks(today);
  // Row-level security limits both reads to Households this person can see.
  const [chores, requests] = await Promise.all([
    supabase
      .from("chores")
      .select("id, name, due_date, effort, assignee_id, done, room, notes")
      .eq("household_id", householdId)
      .is("deleted_at", null)
      .gte("due_date", thisWeek)
      .lte("due_date", addDays(nextWeek, 6))
      .order("due_date")
      .order("created_at")
      .order("id"),
    supabase
      .from("swap_requests")
      .select("id, kind, sender_id, recipient_id, offered_chore_id, requested_chore_id")
      .eq("household_id", householdId)
      .eq("status", "pending"),
  ]);
  if (chores.error) throw chores.error;
  if (requests.error) throw requests.error;
  return {
    today,
    chores: chores.data.map((c) => ({
      id: c.id,
      name: c.name,
      dueDate: c.due_date,
      effort: c.effort as Effort,
      assigneeId: c.assignee_id,
      done: c.done,
      room: c.room,
      notes: c.notes,
    })),
    pendingRequests: requests.data.map((r) => ({
      id: r.id,
      kind: r.kind === "cover" ? ("cover" as const) : ("swap" as const),
      senderId: r.sender_id,
      recipientId: r.recipient_id,
      offeredChoreId: r.offered_chore_id,
      requestedChoreId: r.requested_chore_id,
    })),
  };
}

/**
 * The board's data for one Household, loaded through one function: `refetch`.
 * It runs on mount and whenever `dataVersion` changes (switching Demo member,
 * Reset demo), after every save, and on every live update. Older responses
 * never overwrite newer ones. A failed refetch keeps the last good data on
 * screen.
 */
export function useBoardData(householdId: string, dataVersion: number) {
  return useLiveData(
    useCallback(() => load(householdId), [householdId]),
    dataVersion,
  );
}
