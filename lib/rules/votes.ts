/**
 * Collective decisions (spec 4): how many yes votes a proposal needs and
 * whether it has passed. Mirrors `private.votes_needed` and the tally in
 * `cast_vote`; the database enforces them.
 */

export type VoteKind = "time_zone" | "removal" | "archive" | "restore";

/**
 * Yes votes needed, given the number of eligible voters (the snapshot taken
 * when the proposal is made). Time zone and removal: more than half (for a
 * removal the voters are the Members other than the subject). Archive and
 * restore: everyone.
 */
export function votesNeeded(kind: VoteKind, voters: number): number {
  if (kind === "archive" || kind === "restore") return voters;
  return Math.floor(voters / 2) + 1;
}

/** Removal needs at least three current Members: one of two can never remove the other. */
export function removalAllowed(activeMembers: number): boolean {
  return activeMembers >= 3;
}

export type VoteTally = "open" | "passed" | "rejected";

/** A proposal passes once enough voters said yes, and fails once the voters left can't make up the difference. Not voting is never a yes. */
export function voteTally(input: { needed: number; voters: number; yes: number; no: number }): VoteTally {
  const { needed, voters, yes, no } = input;
  if (yes >= needed) return "passed";
  if (yes + (voters - yes - no) < needed) return "rejected";
  return "open";
}
