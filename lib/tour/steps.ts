/**
 * The guided tour's step definition list (spec 3, "Guided tour" step table).
 *
 * - `info` steps explain something and move on only with Next (or Finish).
 * - `action` steps move on only once the person has done the action; Next is
 *   unavailable on them.
 * - `target` names the control the UI highlights, or null for a centred card.
 *   The UI maps each name to a real element.
 * - `needs` is where the step has to happen. When the person is elsewhere the
 *   tour waits and points them there (`TourProgress.waitingFor`).
 */
export const TOUR_STEP_IDS = [
  "welcome",
  "weekly-totals",
  "your-chores",
  "open-requests",
  "answer-priya",
  "ask-dev",
  "switch-to-dev",
  "accept-as-dev",
  "swap-done",
  "where-next",
] as const;

export type TourStepId = (typeof TOUR_STEP_IDS)[number];
export type TourStepKind = "info" | "action";
export type TourTarget =
  | "weekly-totals"
  | "your-chores"
  | "requests-link"
  | "priya-request"
  | "ask-to-swap"
  | "viewing-as"
  | "your-request"
  | "activity-link"
  | "demo-tools";

/** The pages the app has, as far as the tour cares. */
export type TourPage = "board" | "requests" | "activity" | "households";
/** A Demo member by `members.demo_slot`, never by display name. */
export type DemoSlot = "you" | "dev" | "priya" | "sam";

export interface TourNeeds {
  page?: TourPage;
  acting?: DemoSlot;
}

export interface TourStep {
  id: TourStepId;
  kind: TourStepKind;
  target: TourTarget | null;
  needs: TourNeeds;
  title: string;
  text: string;
}

type StepShape = Omit<TourStep, "id" | "title" | "text">;

const SHAPES: Record<TourStepId, StepShape> = {
  welcome: { kind: "info", target: null, needs: { page: "board" } },
  "weekly-totals": { kind: "info", target: "weekly-totals", needs: { page: "board" } },
  "your-chores": { kind: "info", target: "your-chores", needs: { page: "board", acting: "you" } },
  "open-requests": { kind: "action", target: "requests-link", needs: {} },
  "answer-priya": { kind: "action", target: "priya-request", needs: { page: "requests", acting: "you" } },
  "ask-dev": { kind: "action", target: "ask-to-swap", needs: { page: "board", acting: "you" } },
  "switch-to-dev": { kind: "action", target: "viewing-as", needs: {} },
  "accept-as-dev": { kind: "action", target: "your-request", needs: { page: "requests", acting: "dev" } },
  "swap-done": { kind: "info", target: "activity-link", needs: { page: "board" } },
  "where-next": { kind: "info", target: "demo-tools", needs: {} },
};

function words(name: string): Record<TourStepId, { title: string; text: string }> {
  return {
    welcome: {
      title: `Hi ${name}, welcome to your demo`,
      text: "This Household is just for you to play in. Dev, Priya and Sam are sample housemates, so nothing here is real. Let's try a swap together.",
    },
    "weekly-totals": {
      title: "Weekly totals",
      text: "Each person's total adds up the Effort of their Chores this week. The bar shows what's done and what's still to do, so you can see at a glance if things are fair.",
    },
    "your-chores": {
      title: "Your Chores",
      text: "These are yours. Open a Chore's menu to mark it done or ask someone to swap.",
    },
    "open-requests": {
      title: "Priya is waiting",
      text: "Priya has asked you for a swap. Open Requests to see it.",
    },
    "answer-priya": {
      title: "Accept or decline",
      text: "Check the before and after: her Mop kitchen is heavier than your Take out bins. Either answer is fine.",
    },
    "ask-dev": {
      title: "Ask Dev for a swap",
      text: "Now it's your turn. Open your Clean bathroom's menu and ask Dev to swap it for his Vacuum.",
    },
    "switch-to-dev": {
      title: "Play Dev",
      text: `In your demo you can act as anyone. Switch "Viewing as" to Dev.`,
    },
    "accept-as-dev": {
      title: "Accept as Dev",
      text: `You're Dev now. Accept the request ${name} just sent.`,
    },
    "swap-done": {
      title: "Swapped",
      text: "Both Chores changed hands and both Weekly totals moved. The Activity log keeps a record of every change.",
    },
    "where-next": {
      title: "You're all set",
      text: "Reset demo brings the sample data back whenever you like. The Households page lists every Household you're in. Take the tour replays this any time. Ready to be you again?",
    },
  };
}

/** The steps in order, worded for the person with this display name. */
export function tourSteps(name: string): readonly TourStep[] {
  const text = words(name);
  return TOUR_STEP_IDS.map((id) => ({ id, ...SHAPES[id], ...text[id] }));
}

/** A step's kind, target and needs, without its wording. */
export function stepShape(id: TourStepId): StepShape {
  return SHAPES[id];
}
