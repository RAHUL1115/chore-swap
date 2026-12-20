import { describe, expect, it } from "vitest";
import {
  celebrationKey,
  celebrationMoment,
  shouldClaimCelebration,
  effectiveGoal,
  goalInputSchema,
  goalNeedsPro,
  goalProgress,
  shouldRecordReached,
  type RuleChore,
} from "@/lib/rules";

const MONDAY = "2026-12-14";

function chore(overrides: Partial<RuleChore> & Pick<RuleChore, "id">): RuleChore {
  return {
    name: overrides.id,
    dueDate: "2026-12-16",
    effort: 1,
    assigneeId: "asha",
    done: false,
    deleted: false,
    ...overrides,
  };
}

/** 30 Effort due this week: 24 done (some Unassigned to do). */
function twentyFourOfThirty(): RuleChore[] {
  const chores: RuleChore[] = [];
  for (let i = 0; i < 8; i++) chores.push(chore({ id: `done-${i}`, effort: 3, done: true }));
  chores.push(chore({ id: "todo-1", effort: 3 }));
  chores.push(chore({ id: "unassigned", effort: 3, assigneeId: null }));
  return chores;
}

describe("goalProgress", () => {
  it("24 of 30 Effort is 80%, with Unassigned chores in the total", () => {
    const p = goalProgress(twentyFourOfThirty(), MONDAY, 100);
    expect(p).toEqual({ done: 24, total: 30, percent: 80, reached: false, empty: false });
  });

  it("an Unassigned chore left undone keeps the goal from being reached", () => {
    const chores = [chore({ id: "a", effort: 2, done: true }), chore({ id: "u", effort: 1, assigneeId: null })];
    expect(goalProgress(chores, MONDAY, 100).reached).toBe(false);
    expect(goalProgress(chores, MONDAY, 100).percent).toBe(66);
  });

  it("reaches a custom target exactly at the threshold", () => {
    expect(goalProgress(twentyFourOfThirty(), MONDAY, 80).reached).toBe(true);
    expect(goalProgress(twentyFourOfThirty(), MONDAY, 81).reached).toBe(false);
  });

  it("ignores deleted chores and chores due in other weeks", () => {
    const chores = [
      chore({ id: "a", effort: 2, done: true }),
      chore({ id: "deleted", effort: 3, deleted: true }),
      chore({ id: "last-sunday", effort: 3, dueDate: "2026-12-13" }),
      chore({ id: "next-monday", effort: 3, dueDate: "2026-12-21" }),
      chore({ id: "sunday", effort: 1, dueDate: "2026-12-20", done: true }),
    ];
    expect(goalProgress(chores, MONDAY, 100)).toEqual({ done: 3, total: 3, percent: 100, reached: true, empty: false });
  });

  it("an empty week has no progress and is never reached", () => {
    expect(goalProgress([], MONDAY, 100)).toEqual({ done: 0, total: 0, percent: 0, reached: false, empty: true });
    expect(goalProgress([chore({ id: "d", deleted: true })], MONDAY, 50).empty).toBe(true);
  });

  it("rolls over: next week's progress starts from its own chores", () => {
    const chores = [chore({ id: "this", effort: 3, done: true }), chore({ id: "next", effort: 2, dueDate: "2026-12-22" })];
    expect(goalProgress(chores, MONDAY, 100).reached).toBe(true);
    expect(goalProgress(chores, "2026-12-21", 100)).toEqual({ done: 0, total: 2, percent: 0, reached: false, empty: false });
  });

  it("recomputes after undo and redo", () => {
    const done = [chore({ id: "a", effort: 2, done: true })];
    const undone = [chore({ id: "a", effort: 2, done: false })];
    expect(goalProgress(done, MONDAY, 100).reached).toBe(true);
    expect(goalProgress(undone, MONDAY, 100).reached).toBe(false);
    expect(goalProgress(done, MONDAY, 100).reached).toBe(true);
  });
});

describe("goalInputSchema", () => {
  it("the basic goal is 100% with no reward", () => {
    expect(goalInputSchema.parse({ targetPercent: 100, reward: "  " })).toEqual({ targetPercent: 100, reward: null });
  });

  it("accepts a percentage target and a trimmed reward", () => {
    expect(goalInputSchema.parse({ targetPercent: 80, reward: " Choose movie night " })).toEqual({
      targetPercent: 80,
      reward: "Choose movie night",
    });
  });

  it("refuses targets outside 1–100 and fractions", () => {
    for (const t of [0, 101, 80.5]) expect(goalInputSchema.safeParse({ targetPercent: t, reward: "" }).success).toBe(false);
  });

  it("refuses long or money rewards", () => {
    expect(goalInputSchema.safeParse({ targetPercent: 100, reward: "x".repeat(81) }).success).toBe(false);
    for (const r of ["₹500 each", "$20 voucher", "€5", "£5", "¥5"]) {
      expect(goalInputSchema.safeParse({ targetPercent: 100, reward: r }).success).toBe(false);
    }
  });
});

describe("goalNeedsPro", () => {
  it("only a custom target or a reward needs Household Pro", () => {
    expect(goalNeedsPro({ targetPercent: 100, reward: null })).toBe(false);
    expect(goalNeedsPro({ targetPercent: 90, reward: null })).toBe(true);
    expect(goalNeedsPro({ targetPercent: 100, reward: "Pizza night" })).toBe(true);
  });
});

describe("effectiveGoal", () => {
  it("keeps a Pro Household's target and reward", () => {
    expect(effectiveGoal({ targetPercent: 80, reward: "Pizza" }, true)).toEqual({ targetPercent: 80, reward: "Pizza" });
  });

  it("falls back to the basic goal without Pro", () => {
    expect(effectiveGoal({ targetPercent: 80, reward: "Pizza" }, false)).toEqual({ targetPercent: 100, reward: null });
  });
});

describe("celebrationMoment", () => {
  const base = {
    isCurrentWeek: true,
    reached: true,
    celebrated: true,
    seen: false,
    showCelebrations: true,
    reduceMotion: false,
    prefersReducedMotion: false,
  };

  it("shows an animated celebration once the Household's goal is reached and recorded", () => {
    expect(celebrationMoment(base)).toBe("animated");
  });

  it("is still, not absent, with reduced motion from the Member or the device", () => {
    expect(celebrationMoment({ ...base, reduceMotion: true })).toBe("still");
    expect(celebrationMoment({ ...base, prefersReducedMotion: true })).toBe("still");
  });

  it("shows nothing to a Member who opted out, or who has seen it", () => {
    expect(celebrationMoment({ ...base, showCelebrations: false })).toBeNull();
    expect(celebrationMoment({ ...base, seen: true })).toBeNull();
  });

  it("shows nothing after an undo drops below the target, or before it's recorded, or for another week", () => {
    expect(celebrationMoment({ ...base, reached: false })).toBeNull();
    expect(celebrationMoment({ ...base, celebrated: false })).toBeNull();
    expect(celebrationMoment({ ...base, isCurrentWeek: false })).toBeNull();
  });
});

describe("shouldRecordReached", () => {
  it("asks the database to record a reached goal this week only once", () => {
    expect(shouldRecordReached({ isCurrentWeek: true, active: true, reached: true, celebrated: false })).toBe(true);
    expect(shouldRecordReached({ isCurrentWeek: true, active: true, reached: true, celebrated: true })).toBe(false);
    expect(shouldRecordReached({ isCurrentWeek: false, active: true, reached: true, celebrated: false })).toBe(false);
    expect(shouldRecordReached({ isCurrentWeek: true, active: false, reached: true, celebrated: false })).toBe(false);
    expect(shouldRecordReached({ isCurrentWeek: true, active: true, reached: false, celebrated: false })).toBe(false);
  });
});

describe("shouldClaimCelebration", () => {
  it("claims a celebration once per tab: never again after closing it, and never without one to show", () => {
    expect(shouldClaimCelebration("animated", "m1", "g1", new Set())).toBe(true);
    expect(shouldClaimCelebration("still", "m1", "g1", new Set([celebrationKey("m1", "g1")]))).toBe(false);
    expect(shouldClaimCelebration(null, "m1", "g1", new Set())).toBe(false);
    expect(shouldClaimCelebration("animated", "m1", null, new Set())).toBe(false);
    expect(shouldClaimCelebration("animated", null, "g1", new Set())).toBe(false);
    expect(shouldClaimCelebration("animated", "m1", "g2", new Set([celebrationKey("m1", "g1")]))).toBe(true);
  });

  it("tries again for another Member in the same tab (the Demo owner switching)", () => {
    expect(shouldClaimCelebration("animated", "m2", "g1", new Set([celebrationKey("m1", "g1")]))).toBe(true);
  });
});
