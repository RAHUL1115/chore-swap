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
  /** Action steps: what to do, in a few words. */
  todo?: string;
}

type StepShape = Omit<TourStep, "id" | "title" | "text" | "todo">;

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

function words(name: string): Record<TourStepId, { title: string; text: string; todo?: string }> {
  return {
    welcome: {
      title: `Hi ${name}, welcome to your demo`,
      text: "This Household is yours to play with. Dev, Priya and Sam are sample housemates, so nothing here is real and nothing can break. Let's try a swap together: it takes about two minutes.",
    },
    "weekly-totals": {
      title: "Weekly totals",
      text: "Everyone's Chores add up to a Weekly total of Effort points, split into done and still to do, so you can see at a glance whether things are fair.",
    },
    "your-chores": {
      title: "Your Chores",
      text: "This one is yours. Tick the circle when it's done, or open its menu (the three dots) to edit it or propose a swap.",
    },
    "open-requests": {
      title: "Priya is waiting",
      text: "Priya has asked to swap one of her Chores for one of yours. Requests is where you answer.",
      todo: "Open Requests",
    },
    "answer-priya": {
      title: "Accept or decline",
      text: "Priya offers her Mop kitchen (3 points) for your Take out bins (1 point). The before and after shows what accepting would do to both Weekly totals. Either answer is fine.",
      todo: "Accept or decline Priya's request",
    },
    "ask-dev": {
      title: "Ask Dev for a swap",
      text: "Now it's your turn to ask. Nothing changes on the board until Dev says yes.",
      todo: "Swap your Clean bathroom for Dev's Vacuum",
    },
    "switch-to-dev": {
      title: "Play Dev",
      text: `In your demo you can act as anyone, so you can answer your own request.`,
      todo: `Open "Viewing as" (your name at the top) and choose Dev`,
    },
    "accept-as-dev": {
      title: "Accept as Dev",
      text: `You're Dev now, and ${name}'s request is waiting for you.`,
      todo: `Accept ${name}'s request`,
    },
    "swap-done": {
      title: "Swapped",
      text: "Clean bathroom is Dev's now and Vacuum is yours, and both Weekly totals moved. Activity keeps a record of every change.",
    },
    "where-next": {
      title: "You're all set",
      text: "Reset demo puts the sample data back whenever you like, and Take the tour runs this again: both are in the Viewing as menu. The Households link, top left, lists every Household you're in.",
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
