import { describe, expect, it } from "vitest";
import { assigneeHint, type BoardChore } from "@/lib/board";

const members = [
  { id: "maya", displayName: "Maya", colour: "m1" },
  { id: "dev", displayName: "Dev", colour: "m2" },
  { id: "priya", displayName: "Priya", colour: "m3" },
  { id: "sam", displayName: "Sam", colour: "m4" },
];
const TODAY = "2026-12-17";

function chore(id: string, assigneeId: string | null, effort: 1 | 2 | 3, dueDate = "2026-12-16"): BoardChore {
  return { id, name: id, assigneeId, effort, dueDate, done: false, room: null, notes: null };
}

// Weekly totals Maya 7, Dev 7, Priya 5, Sam 6 (as in the demo), plus Unassigned "fridge".
const demo = [
  chore("m", "maya", 3),
  chore("m2", "maya", 3),
  chore("m3", "maya", 1),
  chore("d", "dev", 3),
  chore("d2", "dev", 3),
  chore("d3", "dev", 1),
  chore("p", "priya", 3),
  chore("p2", "priya", 2),
  chore("s", "sam", 3),
  chore("s2", "sam", 3),
  chore("fridge", null, 2, "2026-12-20"),
];

describe("lightest-load hint", () => {
  it("never offers a Former Member, even with the lightest load", () => {
    const withFormer = [...members, { id: "ex", displayName: "Ex", colour: "m5", former: true }];
    const hint = assigneeHint({ chores: demo, members: withFormer, today: TODAY, dueDate: "2026-12-20", effort: 2 });
    expect(hint.options.map((o) => o.member.id)).toEqual(["maya", "dev", "priya", "sam"]);
    expect(hint.tip).toBe("Priya has the lightest load this week. This chore would bring Priya to 7 pts.");
  });

  it("names the one lightest Member and what this Chore would bring them to (demo step 1)", () => {
    const hint = assigneeHint({ chores: demo, members, today: TODAY, dueDate: "2026-12-20", effort: 2 });
    expect(hint.tip).toBe("Priya has the lightest load this week. This chore would bring Priya to 7 pts.");
    expect(hint.options.map((o) => [o.member.id, o.total, o.lightest])).toEqual([
      ["maya", 7, false],
      ["dev", 7, false],
      ["priya", 5, true],
      ["sam", 6, false],
    ]);
  });

  it("names everyone tied, picks nobody, and talks about next week for a next-week date", () => {
    const hint = assigneeHint({
      chores: [chore("x", "maya", 2, "2026-12-22"), chore("y", "dev", 1, "2026-12-22")],
      members,
      today: TODAY,
      dueDate: "2026-12-23",
      effort: 1,
    });
    expect(hint.tip).toBe(
      "Priya and Sam are tied for the lightest load next week. This chore would bring either to 1 pt.",
    );
  });

  it("says when everyone has the same load", () => {
    expect(assigneeHint({ chores: [], members, today: TODAY, dueDate: TODAY, effort: 3 }).tip).toBe(
      "Everyone has the same load this week.",
    );
  });

  it("leaves out the Chore being edited", () => {
    const hint = assigneeHint({
      chores: demo,
      members,
      today: TODAY,
      dueDate: "2026-12-16",
      effort: 3,
      excludeChoreId: "p",
    });
    expect(hint.options.find((o) => o.member.id === "priya")!.total).toBe(2);
  });
});
