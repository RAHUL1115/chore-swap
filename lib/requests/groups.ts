import type { SwapRequestView } from "./types";

export type RequestTab = "incoming" | "sent" | "betweenOthers" | "past";

export type RequestGroups = Record<RequestTab, SwapRequestView[]>;

const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);

/**
 * Incoming (waiting for the acting Member), Sent (theirs, waiting), Between
 * others (everyone else's pending) and Past (every finished request).
 */
export function groupRequests(requests: readonly SwapRequestView[], me: string | null): RequestGroups {
  const groups: RequestGroups = { incoming: [], sent: [], betweenOthers: [], past: [] };
  for (const r of requests) {
    if (r.status !== "pending") groups.past.push(r);
    else if (r.recipientId === me) groups.incoming.push(r);
    else if (r.senderId === me) groups.sent.push(r);
    else groups.betweenOthers.push(r);
  }
  for (const tab of ["incoming", "sent", "betweenOthers"] as const) {
    groups[tab].sort((a, b) => newestFirst(a.createdAt, b.createdAt));
  }
  groups.past.sort((a, b) => newestFirst(a.resolvedAt ?? a.createdAt, b.resolvedAt ?? b.createdAt));
  return groups;
}

/** The "needs your reply" count: pending requests whose recipient is the acting Member. */
export function needsReplyCount(requests: readonly SwapRequestView[], me: string | null): number {
  if (!me) return 0;
  return requests.filter((r) => r.status === "pending" && r.recipientId === me).length;
}

export function needsReplyLabel(count: number): string {
  return count === 1 ? "1 request needs your reply" : `${count} requests need your reply`;
}

const TAB_ORDER: RequestTab[] = ["incoming", "sent", "betweenOthers", "past"];

/** The first tab with anything in it (Incoming when all are empty). */
export function initialTab(groups: RequestGroups): RequestTab {
  return TAB_ORDER.find((tab) => groups[tab].length > 0) ?? "incoming";
}

/** The Requests screen of a Household. */
export function requestsPath(householdId: string): string {
  return `/h/${householdId}/requests`;
}

/** The fragment that opens Requests on one request (its card's id). */
export function requestHash(requestId: string): string {
  return `#request-${requestId}`;
}
