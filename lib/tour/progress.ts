import type { TourNote, TourState } from "./state";
import type { DemoSlot } from "@/lib/household/acting-member";
import { stepShape, TOUR_STEP_IDS, type TourNeeds, type TourPage, type TourStepId } from "./steps";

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
  /** The Demo household's Swap requests (all of them, or at least the two above), newest first. */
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
  /** Why the tour moved back to this step, to say on the card; null when it didn't. */
  note: TourNote | null;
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
 * What each step relies on having happened, in data (not where you are or who
 * you're viewing as). When it's undone, as after Reset demo or when Dev
 * declines, the step makes no sense any more and the tour moves back.
 */
function reliesOnMissing(id: TourStepId, facts: TourFacts): boolean {
  const priyaAnswered = actionDone("answer-priya", facts);
  const devSent = actionDone("ask-dev", facts);
  switch (id) {
    case "ask-dev":
      return !priyaAnswered;
    case "switch-to-dev":
    case "accept-as-dev":
      return !priyaAnswered || !devSent;
    case "swap-done":
      return !priyaAnswered || !actionDone("accept-as-dev", facts);
    default:
      return false;
  }
}

/** Why your request to Dev is gone: the newest one was declined or cancelled, or there's none (the demo was reset). */
function whyGone(facts: TourFacts): TourNote {
  const newest = facts.requests.find(isDevRequest);
  if (newest?.status === "declined") return "dev-declined";
  if (newest?.status === "cancelled") return "dev-cancelled";
  return "demo-reset";
}

/**
 * Which step to show for the stored state and what the tour can see. Skips
 * forward past every step whose action is already done. Never goes back,
 * except when what a step relies on is undone (Reset demo, or Dev declined or
 * your request was cancelled): then it goes back to the first action step
 * that isn't done, with a note saying why. Returns null when the tour isn't
 * running.
 */
export function progress(state: TourState, facts: TourFacts): TourProgress | null {
  if (state.status !== "in-progress") return null;
  const from = TOUR_STEP_IDS.indexOf(state.step);
  let index = from;
  let note = state.note ?? null;
  if (reliesOnMissing(state.step, facts)) {
    note = actionDone("answer-priya", facts) ? whyGone(facts) : "demo-reset";
    index = TOUR_STEP_IDS.findIndex((id, i) => i >= FIRST_ACTION && !actionDone(id, facts));
  }
  while (index < TOUR_STEP_IDS.length - 1 && movesOn(TOUR_STEP_IDS[index], facts)) index++;
  const step = TOUR_STEP_IDS[index];
  if (index > from) note = null;
  const shape = stepShape(step);
  const kept: TourState = note ? { status: "in-progress", step, note } : { status: "in-progress", step };
  return {
    state: index === from && note === (state.note ?? null) ? state : kept,
    step,
    number: index + 1,
    complete: shape.kind === "info",
    needsReset: index < FIRST_ACTION && ACTIONS.every((id) => actionDone(id, facts)),
    note,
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
