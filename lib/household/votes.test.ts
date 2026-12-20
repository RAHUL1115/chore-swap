import { describe, expect, it } from "vitest";
import { removalCandidates, voteActionError, voteProgress, votesFromRows, voteTitle, type VoteView } from "./votes";

const NOW = new Date("2026-12-19T12:00:00Z");
const members = [
  { id: "m-rahul", displayName: "Rahul" },
  { id: "m-maya", displayName: "Maya" },
  { id: "m-sam", displayName: "Sam" },
];

const row = (over: Partial<Parameters<typeof votesFromRows>[0][number]> = {}) => ({
  id: "p1",
  kind: "time_zone",
  status: "open",
  proposed_by: "m-rahul",
  subject_id: null,
  reason: null,
  time_zone: "Asia/Kolkata",
  needed: 2,
  voters: 3,
  created_at: "2026-12-18T12:00:00Z",
  expires_at: "2026-12-25T12:00:00Z",
  resolved_at: null,
  ...over,
});

describe("votes from rows", () => {
  it("counts the yes and no votes and gives the acting Member's own ballot", () => {
    const [view] = votesFromRows(
      [row()],
      [
        { proposal_id: "p1", member_id: "m-rahul", vote: true },
        { proposal_id: "p1", member_id: "m-maya", vote: null },
        { proposal_id: "p1", member_id: "m-sam", vote: false },
      ],
      "m-maya",
      NOW,
    );
    expect(view).toMatchObject({ id: "p1", status: "open", yes: 1, no: 1, ballot: "pending" });
  });

  it("marks someone outside the voter snapshot as not eligible", () => {
    const [view] = votesFromRows([row({ kind: "removal", subject_id: "m-sam", reason: "Gone", time_zone: null })], [], "m-sam", NOW);
    expect(view.ballot).toBe("not_eligible");
  });

  it("shows an open vote past its seven days as expired before the database records it", () => {
    const [view] = votesFromRows([row({ expires_at: "2026-12-19T11:59:59Z" })], [], "m-maya", NOW);
    expect(view.status).toBe("expired");
  });

  it("lists open votes first, then the rest newest first", () => {
    const views = votesFromRows(
      [
        row({ id: "old", status: "passed", created_at: "2026-12-01T00:00:00Z" }),
        row({ id: "new", status: "rejected", created_at: "2026-12-10T00:00:00Z" }),
        row({ id: "open", created_at: "2026-12-02T00:00:00Z" }),
      ],
      [],
      "m-maya",
      NOW,
    );
    expect(views.map((v) => v.id)).toEqual(["open", "new", "old"]);
  });
});

describe("vote wording", () => {
  const base = votesFromRows([row()], [], "m-maya", NOW)[0];

  it("names what each kind would do", () => {
    expect(voteTitle(base, members, "Flat 5")).toBe("Change the time zone to Asia/Kolkata");
    expect(voteTitle({ ...base, kind: "removal", subjectId: "m-sam" } as VoteView, members, "Flat 5")).toBe("Remove Sam");
    expect(voteTitle({ ...base, kind: "archive" } as VoteView, members, "Flat 5")).toBe("Archive Flat 5");
    expect(voteTitle({ ...base, kind: "restore" } as VoteView, members, "Flat 5")).toBe("Restore Flat 5");
  });

  it("says how far the vote has got", () => {
    expect(voteProgress({ ...base, yes: 1, needed: 2, voters: 3 })).toBe("1 of 2 yes votes needed · 3 can vote");
  });
});

describe("removal candidates", () => {
  it("offers nobody in a Household of two", () => {
    expect(removalCandidates(members.slice(0, 2), "m-rahul")).toEqual([]);
  });
  it("offers every other Member from three up", () => {
    expect(removalCandidates(members, "m-rahul").map((m) => m.id)).toEqual(["m-maya", "m-sam"]);
  });
});

describe("vote errors", () => {
  it("explains the database's codes", () => {
    expect(voteActionError({ message: "removal_needs_three" })).toMatch(/two Members/);
    expect(voteActionError({ message: "vote_already_open" })).toMatch(/already/);
    expect(voteActionError({ message: "time_zone_not_set" })).toMatch(/choose the first/i);
    expect(voteActionError({ message: "already_voted" })).toMatch(/already voted/);
    expect(voteActionError(null)).toMatch(/connection/);
  });
});
