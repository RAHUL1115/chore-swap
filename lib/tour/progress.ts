import type { TourState } from "./state";
import { stepShape, TOUR_STEP_IDS, type DemoSlot, type TourNeeds, type TourPage, type TourStepId } from "./steps";

/**
 * A Swap request in the Demo household as the tour sees it. Fill it from the
 * Requests data the app already loads: map sender and recipient Member ids to
 * their `demo_slot`, and take the Chore names from the request's terms
 * (`offered.name`, `requested.name`). Listing every request is fine; the tour
 * picks out the two it cares about:
 * - Priya → you: Mop kitchen for Take out bins (seeded pending)
 * - you → Dev: Clean bathroom for Vacuum (the one the tour asks you to send)
 */
export interface TourRequest {
  from: DemoSlot;
  to: DemoSlot;
  /** The sender's Chore. */
  offered: string;
  /** The recipient's Chore. */
  requested: string;
  status: "pending" | "accepted" | "declined" | "cancelled";
}

/** What the tour can observe right now. Everything comes from data the app already loads. */
export interface TourFacts {
  /** The page this tab is showing. */
  page: TourPage;
  /** The Demo member this tab is "Viewing as". */
  acting: DemoSlot;
  /** The Demo household's Swap requests (all of them, or at least the two above). */
  requests: readonly TourRequest[];
}

export interface TourProgress {
  /** The state to keep: the tour only ever moves forward on its own. Store it back. */
  state: TourState;
  /** The step to show. */
  step: TourStepId;
  /** 1-based position in the list, for "Step 4 of 10". */
  number: number;
  /** Whether Next (or Finish on the last step) is available. Always false on action steps. */
  complete: boolean;
  /**
   * Every action is already done but none has been reached in this run, as
   * after a replay with changed data: offer Reset demo, or carry on.
   */
  needsReset: boolean;
  /** Where the step needs the person, when they're somewhere else; null when they're in the right place. */
  waitingFor: TourNeeds | null;
}

/** The seeded request the tour asks you to answer: Priya's Mop kitchen for your Take out bins. */
export const isPriyaRequest = (r: Omit<TourRequest, "status">) =>
  r.from === "priya" && r.to === "you" && r.offered === "Mop kitchen" && r.requested === "Take out bins";
/** The request the tour asks you to send: your Clean bathroom for Dev's Vacuum. */
export const isDevRequest = (r: Omit<TourRequest, "status">) =>
  r.from === "you" && r.to === "dev" && r.offered === "Clean bathroom" && r.requested === "Vacuum";

/** Whether an action step's action is done. A missing Priya request counts as answered: there's nothing to answer. */
function actionDone(id: TourStepId, facts: TourFacts): boolean {
  const priyaAnswered = !facts.requests.some((r) => isPriyaRequest(r) && r.status === "pending");
  const devSent = facts.requests.some((r) => isDevRequest(r) && (r.status === "pending" || r.status === "accepted"));
  const devAccepted = facts.requests.some((r) => isDevRequest(r) && r.status === "accepted");
  switch (id) {
    case "open-requests":
      return facts.page === "requests" || priyaAnswered;
    case "answer-priya":
      return priyaAnswered;
    case "ask-dev":
      return devSent;
    case "switch-to-dev":
      return facts.acting === "dev" || devAccepted;
    case "accept-as-dev":
      return devAccepted;
    default:
      return false;
  }
}

/** Whether the tour moves past this step on its own, given the facts. */
function movesOn(id: TourStepId, facts: TourFacts): boolean {
  if (id === "swap-done") return facts.page === "activity";
  return stepShape(id).kind === "action" && actionDone(id, facts);
}

const FIRST_ACTION = TOUR_STEP_IDS.findIndex((id) => stepShape(id).kind === "action");
const ACTIONS = TOUR_STEP_IDS.filter((id) => stepShape(id).kind === "action");

function waitingFor(needs: TourNeeds, facts: TourFacts): TourNeeds | null {
  const missing: TourNeeds = {};
  if (needs.page && needs.page !== facts.page) missing.page = needs.page;
  if (needs.acting && needs.acting !== facts.acting) missing.acting = needs.acting;
  return Object.keys(missing).length > 0 ? missing : null;
}

/**
 * Which step to show for the stored state and what the tour can see. Skips
 * forward past every step whose action is already done; never goes back.
 * Returns null when the tour isn't running.
 */
export function progress(state: TourState, facts: TourFacts): TourProgress | null {
  if (state.status !== "in-progress") return null;
  const from = TOUR_STEP_IDS.indexOf(state.step);
  let index = from;
  while (index < TOUR_STEP_IDS.length - 1 && movesOn(TOUR_STEP_IDS[index], facts)) index++;
  const step = TOUR_STEP_IDS[index];
  const shape = stepShape(step);
  return {
    state: index === from ? state : { status: "in-progress", step },
    step,
    number: index + 1,
    complete: shape.kind === "info",
    needsReset: index < FIRST_ACTION && ACTIONS.every((id) => actionDone(id, facts)),
    waitingFor: waitingFor(shape.needs, facts),
  };
}

/**
 * Back: the previous step, passing over action steps whose action is done
 * (going back to them would only skip forward again). Stays on the first step.
 */
export function back(state: TourState, facts: TourFacts): TourState {
  if (state.status !== "in-progress") return state;
  let index = TOUR_STEP_IDS.indexOf(state.step) - 1;
  while (index > 0 && stepShape(TOUR_STEP_IDS[index]).kind === "action" && actionDone(TOUR_STEP_IDS[index], facts)) index--;
  return { status: "in-progress", step: TOUR_STEP_IDS[Math.max(index, 0)] };
}
