import type { DemoSlot } from "@/lib/household/acting-member";

/**
 * The `data-tour` hooks: the names real controls carry so the guided tour can
 * find and highlight them. Every component and the tour itself use these.
 */
export const TOUR_HOOK = {
  weeklyTotals: "weekly-totals",
  /** Board rows: your first Chore. */
  yourChores: "your-chores",
  /** Board rows: your Clean bathroom, the one the tour asks you to swap. */
  askToSwap: "ask-to-swap",
  choreMenu: "chore-menu",
  boardLink: "board-link",
  requestsLink: "requests-link",
  activityLink: "activity-link",
  householdsLink: "households-link",
  incomingTab: "requests-tab-incoming",
  /** Request cards: Priya's pending request to you, and yours to Dev. */
  priyaRequest: "priya-request",
  yourRequest: "your-request",
  /** Inside a request card: its two sides, before/after and buttons. */
  requestTerms: "request-terms",
  requestPreview: "request-preview",
  requestActions: "request-actions",
  viewingAs: "viewing-as",
} as const;

export type TourHook = (typeof TOUR_HOOK)[keyof typeof TOUR_HOOK] | `viewing-as-${DemoSlot}`;

/** The hook on a Demo member's entry in the Viewing as menu. */
export const viewingAsHook = (slot: DemoSlot): TourHook => `viewing-as-${slot}`;
