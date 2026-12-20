import { addDays, isoWeekday, type IsoDate } from "./dates";

/** One Member's place in a Schedule's Rotation. Positions only grow: a new Member is appended after the last. */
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

export interface RotationTurn {
  date: IsoDate;
  /** Null: nobody in the Rotation was available, so the Chore is Unassigned. */
  memberId: string | null;
}

/**
 * A weekly Schedule's occurrence dates from `from` to `through` (inclusive):
 * the start date's weekday, never before the start date.
 */
export function occurrenceDates(startsOn: IsoDate, from: IsoDate, through: IsoDate): IsoDate[] {
  const first = from > startsOn ? addDays(from, (isoWeekday(startsOn) - isoWeekday(from) + 7) % 7) : startsOn;
  const dates: IsoDate[] = [];
  for (let date = first; date <= through; date = addDays(date, 7)) dates.push(date);
  return dates;
}

/** A weekly Schedule's next `count` occurrence dates after `after` (exclusive). */
export function nextOccurrences(startsOn: IsoDate, after: IsoDate, count: number): IsoDate[] {
  const from = addDays(after, 1);
  return occurrenceDates(startsOn, from, addDays(from > startsOn ? from : startsOn, 7 * count)).slice(0, count);
}

function isAway(memberId: string, date: IsoDate, unavailable: readonly Unavailability[]): boolean {
  return unavailable.some((u) => u.memberId === memberId && u.startsOn <= date && date <= u.endsOn);
}

/**
 * Who takes each date's turn, in order. Mirrors the database's generation
 * (`private.rotation_pick`): start at the first slot at or after
 * `nextPosition` (wrapping round), skip Members unavailable that date, and
 * continue after the Member selected. When nobody is available the Chore is
 * Unassigned and the turn stays where it was.
 */
export function rotationTurns({
  slots,
  nextPosition,
  dates,
  unavailable,
}: {
  slots: readonly RotationSlot[];
  nextPosition: number;
  dates: readonly IsoDate[];
  unavailable: readonly Unavailability[];
}): RotationTurn[] {
  const ordered = [...slots].sort((a, b) => a.position - b.position);
  let next = nextPosition;
  return dates.map((date) => {
    const start = ordered.findIndex((s) => s.position >= next);
    const walk = start < 0 ? ordered : [...ordered.slice(start), ...ordered.slice(0, start)];
    const picked = walk.find((s) => !isAway(s.memberId, date, unavailable));
    if (!picked) return { date, memberId: null };
    next = picked.position + 1;
    return { date, memberId: picked.memberId };
  });
}
