import type { IsoDate } from "./dates";

/**
 * A Schedule's turn rules live in the database (private.pick_turn), which
 * both generation and the previews use (preview_schedule, schedule_previews),
 * so the app never predicts turns itself.
 */

/** One Member's place in a Schedule's Rotation, in turn order. */
export interface RotationSlot {
  memberId: string;
  position: number;
}

/** A Member's inclusive unavailable date range. */
export interface Unavailability {
  memberId: string;
  startsOn: IsoDate;
  endsOn: IsoDate;
}
