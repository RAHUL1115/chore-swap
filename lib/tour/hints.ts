import type { TourNote } from "./state";
import type { DemoSlot } from "@/lib/household/acting-member";
import type { TourNeeds, TourPage } from "./steps";

const PLACE: Record<TourPage, { on: string; go: string }> = {
  board: { on: "the board", go: "Go to the board" },
  requests: { on: "Requests", go: "Go to Requests" },
  activity: { on: "Activity", go: "Go to Activity" },
  households: { on: "the Households page", go: "Go to Households" },
};

/**
 * What the step card says, and what its "Show me" button is called, when the
 * step needs the person on another page or acting as another Demo member
 * (`TourProgress.waitingFor`).
 */
export function waitingHint(
  needs: TourNeeds,
  context: { names: Readonly<Record<DemoSlot, string>>; acting: DemoSlot },
): { text: string; action: string } {
  const { names, acting } = context;
  if (needs.page && needs.acting) {
    return { text: `This step happens on ${PLACE[needs.page].on}, viewing as ${names[needs.acting]}.`, action: "Take me there" };
  }
  if (needs.page) return { text: `This step happens on ${PLACE[needs.page].on}.`, action: PLACE[needs.page].go };
  if (needs.acting) {
    const forWhom = needs.acting === "you" ? "you" : names[needs.acting];
    return {
      text: `You're viewing as ${names[acting]}. This step is for ${forWhom}.`,
      action: needs.acting === "you" ? `Switch back to ${names.you}` : `Switch to ${names[needs.acting]}`,
    };
  }
  return { text: "", action: "" };
}

/** What the step card says when the tour moved back to it (`TourProgress.note`). */
export function noteText(note: TourNote, names: Readonly<Record<DemoSlot, string>>): string {
  switch (note) {
    case "dev-declined":
      return `${names.dev} declined. Try again.`;
    case "dev-cancelled":
      return "Your request was cancelled. Send a new one.";
    case "demo-reset":
      return "The demo was reset, so let's pick up from here.";
  }
}
