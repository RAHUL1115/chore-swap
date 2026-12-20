import { describe, expect, it } from "vitest";
import { badgeLines, badgeMoment, badgeMomentText, type Badge } from "@/lib/rules";

function badge(overrides: Partial<Badge> & Pick<Badge, "id" | "kind">): Badge {
  return { choreName: "Bins", awardedAt: "2026-12-20T10:00:00Z", revoked: false, ...overrides };
}

describe("badgeLines", () => {
  it("counts only standing badges, in the Member's own words, singular and plural", () => {
    const lines = badgeLines([
      badge({ id: "1", kind: "cover_taken" }),
      badge({ id: "2", kind: "recurring_done" }),
      badge({ id: "3", kind: "recurring_done" }),
      badge({ id: "4", kind: "recurring_done", revoked: true }),
    ]);
    expect(lines).toEqual([
      { kind: "cover_taken", count: 1, text: "You covered 1 chore for a housemate." },
      { kind: "recurring_done", count: 2, text: "You completed 2 recurring chores." },
    ]);
  });

  it("leaves out a kind with no standing badges", () => {
    expect(badgeLines([badge({ id: "1", kind: "cover_taken", revoked: true })])).toEqual([]);
    expect(badgeLines([badge({ id: "1", kind: "cover_taken" }), badge({ id: "2", kind: "cover_taken" })])).toEqual([
      { kind: "cover_taken", count: 2, text: "You covered 2 chores for housemates." },
    ]);
  });
});

describe("badgeMoment", () => {
  const base = { earned: true, showCelebrations: true, reduceMotion: false, prefersReducedMotion: false };
  it("animates a newly earned badge when motion is welcome", () => {
    expect(badgeMoment(base)).toBe("animated");
  });
  it("is still when the Member or their device asks for reduced motion", () => {
    expect(badgeMoment({ ...base, reduceMotion: true })).toBe("still");
    expect(badgeMoment({ ...base, prefersReducedMotion: true })).toBe("still");
  });
  it("shows nothing when celebrations are off or nothing was earned", () => {
    expect(badgeMoment({ ...base, showCelebrations: false })).toBeNull();
    expect(badgeMoment({ ...base, earned: false })).toBeNull();
  });
});

describe("badgeMomentText", () => {
  it("thanks the Member for one badge, naming the Chore", () => {
    expect(badgeMomentText([badge({ id: "1", kind: "cover_taken", choreName: "Fix shelf" })])).toBe(
      "Thanks for covering Fix shelf.",
    );
    expect(badgeMomentText([badge({ id: "1", kind: "recurring_done", choreName: "Bins" })])).toBe(
      "Thanks for keeping up with Bins.",
    );
  });
  it("sums up several at once", () => {
    expect(
      badgeMomentText([badge({ id: "1", kind: "cover_taken" }), badge({ id: "2", kind: "recurring_done" })]),
    ).toBe("You earned 2 new badges. Thanks for helping out.");
  });
});
