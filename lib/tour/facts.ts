import { isDevRequest, isPriyaRequest, type TourFacts, type TourRequest } from "./progress";
import type { DemoSlot, TourPage } from "./steps";

/**
 * Turning what the app already loads into the tour's facts, and deciding
 * which real controls carry a `data-tour` hook for the UI to highlight.
 */

/** A Member as far as the tour cares. */
export interface FactsMember {
  id: string;
  demoSlot: DemoSlot | null;
}

/** The parts of a loaded Swap request the tour reads. */
export interface FactsRequest {
  senderId: string;
  recipientId: string;
  offered: { name: string };
  requested: { name: string };
  status: TourRequest["status"];
}

/** The page a path shows, or null for one the tour doesn't know. */
export function pageFromPath(pathname: string, householdId: string): TourPage | null {
  if (pathname.replace(/\/$/, "") === "/households") return "households";
  const base = `/h/${householdId}`;
  const rest = pathname.replace(/\/$/, "");
  if (rest === base) return "board";
  if (rest === `${base}/requests`) return "requests";
  if (rest === `${base}/activity`) return "activity";
  return null;
}

function slotOf(members: readonly FactsMember[], id: string | null): DemoSlot | null {
  return members.find((m) => m.id === id)?.demoSlot ?? null;
}

function asTourRequest(r: FactsRequest, members: readonly FactsMember[]): TourRequest | null {
  const from = slotOf(members, r.senderId);
  const to = slotOf(members, r.recipientId);
  if (!from || !to) return null;
  return { from, to, offered: r.offered.name, requested: r.requested.name, status: r.status };
}

/** What the tour can observe, or null while it can't tell (nobody acting, or an unknown page). */
export function tourFacts(input: {
  pathname: string;
  householdId: string;
  members: readonly FactsMember[];
  actingId: string | null;
  requests: readonly FactsRequest[];
}): TourFacts | null {
  const page = pageFromPath(input.pathname, input.householdId);
  const acting = slotOf(input.members, input.actingId);
  if (!page || !acting) return null;
  return {
    page,
    acting,
    requests: input.requests.flatMap((r) => asTourRequest(r, input.members) ?? []),
  };
}

/** The `data-tour` hook for a request card: Priya's pending request, or yours to Dev while pending. */
export function requestHook(r: FactsRequest, members: readonly FactsMember[]): "priya-request" | "your-request" | null {
  const t = asTourRequest(r, members);
  if (!t || t.status !== "pending") return null;
  if (isPriyaRequest(t)) return "priya-request";
  if (isDevRequest(t)) return "your-request";
  return null;
}

interface HookRow {
  chore: { id: string; name: string; assigneeId: string | null; done: boolean };
}

/**
 * `data-tour` hooks for board rows, by Chore id (space-separated when one row
 * has two): the first Chore of the "you" Demo member (one still to do if
 * there is one), and your unfinished
 * Clean bathroom, the one the tour asks you to swap.
 */
export function choreHooks(rows: readonly HookRow[], members: readonly FactsMember[]): Record<string, string> {
  const you = members.find((m) => m.demoSlot === "you")?.id;
  const hooks: Record<string, string[]> = {};
  const add = (id: string, hook: string) => (hooks[id] ??= []).push(hook);
  const mine = rows.filter((r) => you && r.chore.assigneeId === you);
  const first = mine.find((r) => !r.chore.done) ?? mine[0];
  if (first) add(first.chore.id, "your-chores");
  const swap = mine.find((r) => r.chore.name === "Clean bathroom" && !r.chore.done);
  if (swap) add(swap.chore.id, "ask-to-swap");
  return Object.fromEntries(Object.entries(hooks).map(([id, list]) => [id, list.join(" ")]));
}
