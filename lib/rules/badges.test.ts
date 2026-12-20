import { describe, expect, it } from "vitest";
import { badgeLines, badgeMoment, badgeMomentText, type Badge } from "@/lib/rules";

function badge(overrides: Partial<Badge> & Pick<Badge, "id" | "kind">): Badge {
  return { choreName: "Bins", awardedAt: "2026-12-20T10:00:00Z", ...overrides };
}

describe("badgeLines", () => {
  it("words the Member's own standing badges, singular and plural", () => {
    expect(badgeLines({ cover_taken: 1, recurring_done: 2 })).toEqual([
      { kind: "cover_taken", count: 1, text: "You covered 1 chore for another Member." },
      { kind: "recurring_done", count: 2, text: "You completed 2 recurring chores." },
    ]);
    expect(badgeLines({ cover_taken: 2, recurring_done: 1 })).toEqual([
      { kind: "cover_taken", count: 2, text: "You covered 2 chores for other Members." },
      { kind: "recurring_done", count: 1, text: "You completed 1 recurring chore." },
    ]);
  });

  it("leaves out a kind with no standing badges", () => {
    expect(badgeLines({ cover_taken: 0, recurring_done: 0 })).toEqual([]);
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
