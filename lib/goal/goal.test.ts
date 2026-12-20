import { describe, expect, it } from "vitest";
import { goalDraft, type WeeklyGoal } from "./goal";

function goal(weekStart: string, overrides: Partial<WeeklyGoal> = {}): WeeklyGoal {
  return { id: weekStart, weekStart, targetPercent: 100, reward: null, active: true, celebratedAt: null, ...overrides };
}

describe("goalDraft", () => {
  it("edits the week's own goal", () => {
    expect(goalDraft([goal("2026-12-14", { targetPercent: 80, reward: "Pizza" })], "2026-12-14")).toEqual({
      targetPercent: 80,
      reward: "Pizza",
    });
  });

  it("offers the latest earlier goal for a new week, so renewing is one step", () => {
    const goals = [goal("2026-12-07", { targetPercent: 70 }), goal("2026-12-14", { targetPercent: 90, reward: "Film" })];
    expect(goalDraft(goals, "2026-12-21")).toEqual({ targetPercent: 90, reward: "Film" });
  });

  it("starts from the basic goal otherwise", () => {
    expect(goalDraft([goal("2026-12-21", { targetPercent: 60 })], "2026-12-14")).toEqual({ targetPercent: 100, reward: null });
  });
});
