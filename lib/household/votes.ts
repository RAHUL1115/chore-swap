import { byErrorCode, HOUSEHOLD_ARCHIVED, NOT_ALLOWED, SAVE_FAILED } from "@/lib/errors/codes";
import { removalAllowed, type VoteKind } from "@/lib/rules";

/** A proposal's state. `expired` also covers an open one past its seven days that the database hasn't recorded yet. */
export type VoteStatus = "open" | "passed" | "rejected" | "expired" | "invalidated" | "withdrawn";

/** The acting Member's part in a vote: not in its voter snapshot, not voted yet, or their vote. */
export type Ballot = "not_eligible" | "pending" | "yes" | "no";

export interface VoteView {
  id: string;
  kind: VoteKind;
  status: VoteStatus;
  proposedBy: string;
  subjectId: string | null;
  reason: string | null;
  timeZone: string | null;
  needed: number;
  voters: number;
  yes: number;
  no: number;
  ballot: Ballot;
  createdAt: string;
  expiresAt: string;
  resolvedAt: string | null;
}

export const PROPOSAL_COLUMNS =
  "id, kind, status, proposed_by, subject_id, reason, time_zone, needed, voters, created_at, expires_at, resolved_at";
export const PROPOSAL_VOTE_COLUMNS = "proposal_id, member_id, vote";

export interface ProposalRow {
  id: string;
  kind: string;
  status: string;
  proposed_by: string;
  subject_id: string | null;
  reason: string | null;
  time_zone: string | null;
  needed: number;
  voters: number;
  created_at: string;
  expires_at: string;
  resolved_at: string | null;
}

export interface ProposalVoteRow {
  proposal_id: string;
  member_id: string;
  vote: boolean | null;
}

/** The screen's view of the Household's votes: open ones first, then the rest newest first. */
export function votesFromRows(
  proposals: readonly ProposalRow[],
  ballots: readonly ProposalVoteRow[],
  actorId: string,
  now: Date,
): VoteView[] {
  const views = proposals.map((p): VoteView => {
    const mine = ballots.filter((b) => b.proposal_id === p.id);
    const own = mine.find((b) => b.member_id === actorId);
    const expired = p.status === "open" && new Date(p.expires_at).getTime() <= now.getTime();
    return {
      id: p.id,
      kind: p.kind as VoteKind,
      status: expired ? "expired" : (p.status as VoteStatus),
      proposedBy: p.proposed_by,
      subjectId: p.subject_id,
      reason: p.reason,
      timeZone: p.time_zone,
      needed: p.needed,
      voters: p.voters,
      yes: mine.filter((b) => b.vote === true).length,
      no: mine.filter((b) => b.vote === false).length,
      ballot: !own ? "not_eligible" : own.vote === null ? "pending" : own.vote ? "yes" : "no",
      createdAt: p.created_at,
      expiresAt: p.expires_at,
      resolvedAt: p.resolved_at,
    };
  });
  return views.sort((a, b) => {
    const open = Number(b.status === "open") - Number(a.status === "open");
    return open !== 0 ? open : b.createdAt.localeCompare(a.createdAt);
  });
}

interface Named {
  id: string;
  displayName: string;
}

/** What the vote would do: "Change the time zone to Asia/Kolkata", "Remove Sam". */
export function voteTitle(vote: VoteView, members: readonly Named[], householdName: string): string {
  switch (vote.kind) {
    case "time_zone":
      return `Change the time zone to ${vote.timeZone}`;
    case "removal":
      return `Remove ${members.find((m) => m.id === vote.subjectId)?.displayName ?? "a Member"}`;
    case "archive":
      return `Archive ${householdName}`;
    case "restore":
      return `Restore ${householdName}`;
  }
}

/** "1 of 2 yes votes needed · 3 can vote". */
export function voteProgress(vote: Pick<VoteView, "yes" | "needed" | "voters">): string {
  return `${vote.yes} of ${vote.needed} yes votes needed · ${vote.voters} can vote`;
}

export const OUTCOME_LABEL: Record<Exclude<VoteStatus, "open">, string> = {
  passed: "Passed",
  rejected: "Rejected",
  expired: "Expired",
  invalidated: "Cancelled: the Members changed",
  withdrawn: "Withdrawn",
};

/** Whom the acting Member may propose to remove: every other current Member, but nobody in a Household of two. */
export function removalCandidates<M extends Named>(activeMembers: readonly M[], actorId: string): M[] {
  if (!removalAllowed(activeMembers.length)) return [];
  return activeMembers.filter((m) => m.id !== actorId);
}

/** The fixed codes rename_household, the propose_* functions, cast_vote, withdraw_proposal and leave_household raise. */
const VOTE_ERRORS: Record<string, string> = {
  invalid_name: "Give the Household a name of up to 60 characters.",
  invalid_time_zone: "Choose a time zone from the list.",
  same_time_zone: "That's already the Household's time zone.",
  time_zone_not_set: "No time zone is chosen yet: choose the first one directly, no vote needed.",
  invalid_reason: "Give a reason of up to 200 characters.",
  invalid_subject: "Choose another current Member.",
  removal_needs_three: "In a Household of two Members, neither can remove the other.",
  vote_already_open: "There's already an open vote on this. Vote on that one instead.",
  vote_not_found: "This vote no longer exists.",
  not_eligible: "You can't vote on this one.",
  already_voted: "You've already voted on this.",
  not_proposer: "Only the Member who proposed it can withdraw it.",
  already_archived: "The Household is already archived.",
  not_archived: "The Household isn't archived.",
  household_archived: HOUSEHOLD_ARCHIVED,
  not_allowed: NOT_ALLOWED,
};

/** A readable reason a rename or vote action failed. */
export const voteActionError = byErrorCode(VOTE_ERRORS, SAVE_FAILED);
