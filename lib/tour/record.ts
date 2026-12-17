import { notStarted, parseTourState, type TourState } from "./state";

/**
 * What the browser stores per Account: the tour's state and the tab that runs
 * it. Only the owning tab shows the tour (spec: "It runs only in the tab that
 * started it"); other tabs stay quiet. Tab ids live in each tab's
 * sessionStorage, so a reload keeps ownership.
 */
export interface TourRecord {
  state: TourState;
  /** The owning tab's id, or null when no tab runs it (not started, over, or its tab closed). */
  owner: string | null;
}

export function parseTourRecord(raw: string | null): TourRecord {
  if (!raw) return { state: notStarted, owner: null };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { state: notStarted, owner: null };
  }
  const state = parseTourState(value);
  const owner = (value as { owner?: unknown }).owner;
  return { state, owner: state.status === "in-progress" && typeof owner === "string" ? owner : null };
}

export function serializeTourRecord(record: TourRecord): string {
  return JSON.stringify({ ...record.state, owner: record.owner });
}

/** Whether this tab shows the tour. */
export function runsHere(record: TourRecord, tabId: string): boolean {
  return record.state.status === "in-progress" && record.owner === tabId;
}

/**
 * Store a new state from this tab. Starting, replaying or moving on makes this
 * tab the owner (a replay takes the tour from another tab); a finished or
 * skipped tour has no owner.
 */
export function setTourState(state: TourState, tabId: string): TourRecord {
  return { state, owner: state.status === "in-progress" ? tabId : null };
}

/** The owning tab is closing: let another tab pick the tour up. */
export function releaseTour(record: TourRecord, tabId: string): TourRecord {
  return record.owner === tabId ? { ...record, owner: null } : record;
}

/** A tab opened or focused while an in-progress tour has no owner takes it over. */
export function claimTour(record: TourRecord, tabId: string): TourRecord {
  return record.state.status === "in-progress" && record.owner === null ? { ...record, owner: tabId } : record;
}
