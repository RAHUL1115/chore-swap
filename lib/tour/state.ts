import { stepShape, TOUR_STEP_IDS, type TourStepId } from "./steps";

/**
 * The tour's state as the browser keeps it, per Account (spec: "Where the
 * tour state lives"). The UI stores it; this module only computes it.
 */
export type TourState =
  | { status: "not-started" }
  | { status: "in-progress"; step: TourStepId; note?: TourNote }
  | { status: "finished" }
  | { status: "skipped" };

/**
 * Why the tour moved back on its own (the one exception to "never moves
 * backwards"): your request to Dev was declined or cancelled, or the demo was
 * reset. Kept with the step it moved back to, until the tour moves on.
 */
export const TOUR_NOTES = ["dev-declined", "dev-cancelled", "demo-reset"] as const;
export type TourNote = (typeof TOUR_NOTES)[number];

export const notStarted: TourState = { status: "not-started" };

/** Whether the tour should open on its own: only the very first time, never after a skip or finish. */
export function shouldAutoStart(state: TourState): boolean {
  return state.status === "not-started";
}

/** Start the tour on first visit. Does nothing once it has started, finished or been skipped. */
export function start(state: TourState): TourState {
  return state.status === "not-started" ? { status: "in-progress", step: TOUR_STEP_IDS[0] } : state;
}

const LAST = TOUR_STEP_IDS.length - 1;

/** Next, on a step that only explains something. Does nothing on action steps (they move on when done) or the last step (use Finish). */
export function next(state: TourState): TourState {
  if (state.status !== "in-progress") return state;
  const index = TOUR_STEP_IDS.indexOf(state.step);
  if (index === LAST || stepShape(state.step).kind !== "info") return state;
  return { status: "in-progress", step: TOUR_STEP_IDS[index + 1] };
}

/** Finish, on the last step only. */
export function finish(state: TourState): TourState {
  return state.status === "in-progress" && state.step === TOUR_STEP_IDS[LAST] ? { status: "finished" } : state;
}

/** Skip tour, from any step (Escape counts as Skip after a confirmation, which the UI asks for). */
export function skip(state: TourState): TourState {
  return state.status === "in-progress" ? { status: "skipped" } : state;
}

/** "Take the tour": start again from the welcome step, whatever happened before. */
export function replay(): TourState {
  return { status: "in-progress", step: TOUR_STEP_IDS[0] };
}

/** Read a stored value back (e.g. parsed JSON from browser storage). Anything unreadable counts as not started. */
export function parseTourState(value: unknown): TourState {
  if (typeof value !== "object" || value === null) return notStarted;
  const { status, step, note } = value as { status?: unknown; step?: unknown; note?: unknown };
  if (status === "finished" || status === "skipped") return { status };
  if (status === "in-progress" && (TOUR_STEP_IDS as readonly unknown[]).includes(step)) {
    const known = (TOUR_NOTES as readonly unknown[]).includes(note);
    return known ? { status, step: step as TourStepId, note: note as TourNote } : { status, step: step as TourStepId };
  }
  return notStarted;
}
