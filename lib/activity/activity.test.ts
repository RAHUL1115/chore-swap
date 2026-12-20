import { describe, expect, it } from "vitest";
import { activityEntries, activityEntry, groupByDay, type ActivityRow } from "./activity";

const MAYA = { id: "m-maya", displayName: "Maya", colour: "m1" };
const DEV = { id: "m-dev", displayName: "Dev", colour: "m2" };
const SAM = { id: "m-sam", displayName: "Sam", colour: "m4" };
const members = [MAYA, DEV, SAM];

const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

function row(overrides: Partial<ActivityRow>): ActivityRow {
  return {
    id: 1,
    kind: "chore_assigned",
    summary: "",
    changes: null,
    snapshot: null,
    choreId: null,
    actorMemberId: MAYA.id,
    createdAt: at(2026, 11, 17, 9, 40),
    ...overrides,
  };
}

describe("activityEntry", () => {
  it("shows who in bold and the rest of the database's summary after it", () => {
    const entry = activityEntry(row({ summary: "Maya assigned Clean fridge to Priya" }), members);
    expect(entry.who).toEqual({ name: "Maya", colour: "m1" });
    expect(entry.lead).toBe("Maya");
    expect(entry.text).toBe("assigned Clean fridge to Priya");
    expect(entry.time).toBe("9:40 AM");
  });

  it("keeps a summary whole when it doesn't start with the acting Member's name", () => {
    const summary = "Sam's swap was cancelled because Dev completed Wash towels: Clean oven for Wash towels";
    const entry = activityEntry(row({ kind: "swap_cancelled", summary, actorMemberId: DEV.id }), members);
    expect(entry.who?.name).toBe("Dev");
    expect(entry.lead).toBeNull();
    expect(entry.text).toBe(summary);
  });

  it("shows a demo reset with no acting Member", () => {
    const entry = activityEntry(row({ kind: "demo_reset", summary: "Demo reset", actorMemberId: null }), members);
    expect(entry.who).toBeNull();
    expect(entry.lead).toBeNull();
    expect(entry.text).toBe("Demo reset");
  });

  it("shows an edit as a short headline plus each changed field old → new", () => {
    const entry = activityEntry(
      row({
        kind: "chore_edited",
        summary: "Maya edited Vacuum: name Vacuum → Hoover; due date Thu 17 Dec → Fri 18 Dec; effort 2 → 3; room none → Kitchen",
        changes: {
          room: { old: null, new: "Kitchen" },
          effort: { old: 2, new: 3 },
          name: { old: "Vacuum", new: "Hoover" },
          due_date: { old: "2026-12-17", new: "2026-12-18" },
        },
      }),
      members,
    );
    expect(entry.text).toBe("edited Vacuum");
    expect(entry.changes).toEqual([
      { label: "Name", from: "Vacuum", to: "Hoover" },
      { label: "Due date", from: "Thu 17 Dec", to: "Fri 18 Dec" },
      { label: "Effort", from: "2 pts", to: "3 pts" },
      { label: "Room", from: "None", to: "Kitchen" },
    ]);
  });

  it("finds the edit headline when the name didn't change", () => {
    const entry = activityEntry(
      row({
        kind: "chore_edited",
        summary: "Maya edited Water plants: notes none → Use the blue can",
        changes: { notes: { old: null, new: "Use the blue can" } },
      }),
      members,
    );
    expect(entry.text).toBe("edited Water plants");
    expect(entry.changes).toEqual([{ label: "Notes", from: "None", to: "Use the blue can" }]);
  });

  it("keeps the deleted Chore's full details on a deletion", () => {
    const entry = activityEntry(
      row({
        kind: "chore_deleted",
        summary: "Dev deleted Clean oven",
        actorMemberId: DEV.id,
        snapshot: {
          id: "c1",
          name: "Clean oven",
          due_date: "2026-12-19",
          effort: 3,
          assignee_id: SAM.id,
          done: false,
          room: "Kitchen",
          notes: "Racks too",
          deleted_at: null,
        },
      }),
      members,
    );
    expect(entry.text).toBe("deleted Clean oven");
    expect(entry.deleted).toEqual([
      { label: "Name", value: "Clean oven" },
      { label: "Due date", value: "Sat 19 Dec" },
      { label: "Effort", value: "3 pts" },
      { label: "Assignee", value: "Sam" },
      { label: "Status", value: "To do" },
      { label: "Room", value: "Kitchen" },
      { label: "Notes", value: "Racks too" },
    ]);
  });

  it("shows an unassigned, done deleted Chore with empty room and notes", () => {
    const entry = activityEntry(
      row({
        kind: "chore_deleted",
        summary: "Maya deleted Descale kettle",
        snapshot: { name: "Descale kettle", due_date: "2026-12-17", effort: 1, assignee_id: null, done: true, room: null, notes: null },
      }),
      members,
    );
    expect(entry.deleted).toContainEqual({ label: "Assignee", value: "Unassigned" });
    expect(entry.deleted).toContainEqual({ label: "Status", value: "Done" });
    expect(entry.deleted).toContainEqual({ label: "Effort", value: "1 pt" });
    expect(entry.deleted).toContainEqual({ label: "Room", value: "None" });
  });
  it.each([
    ["household_created", "Maya created Flat 4B", "created Flat 4B"],
    ["invite_created", "Maya invited sam@example.com", "invited sam@example.com"],
    ["invite_cancelled", "Maya cancelled the Invite for sam@example.com", "cancelled the Invite for sam@example.com"],
  ])("shows %s with the acting Member in bold", (kind, summary, text) => {
    const entry = activityEntry(row({ kind, summary }), members);
    expect(entry.who).toEqual({ name: "Maya", colour: "m1" });
    expect(entry.lead).toBe("Maya");
    expect(entry.text).toBe(text);
    expect(entry.changes).toBeUndefined();
    expect(entry.deleted).toBeUndefined();
  });

  it("shows a join with the new Member in bold", () => {
    const entry = activityEntry(row({ kind: "member_joined", summary: "Sam joined Flat 4B", actorMemberId: SAM.id }), members);
    expect(entry.who).toEqual({ name: "Sam", colour: "m4" });
    expect(entry.lead).toBe("Sam");
    expect(entry.text).toBe("joined Flat 4B");
  });

  it("shows a rejoin with the returning Member in bold", () => {
    const entry = activityEntry(row({ kind: "member_rejoined", summary: "Sam rejoined Flat 4B", actorMemberId: SAM.id }), members);
    expect(entry.lead).toBe("Sam");
    expect(entry.text).toBe("rejoined Flat 4B");
  });

  it("shows the first choice of the Household's time zone", () => {
    const entry = activityEntry(
      row({ kind: "time_zone_set", summary: "Sam set the Household's time zone to Europe/Paris", actorMemberId: SAM.id }),
      members,
    );
    expect(entry.lead).toBe("Sam");
    expect(entry.text).toBe("set the Household's time zone to Europe/Paris");
  });
});

describe("activityEntries", () => {
  const deletion = (id: number, choreId: string) =>
    row({
      id,
      kind: "chore_deleted",
      summary: "Dev deleted Clean oven",
      actorMemberId: DEV.id,
      choreId,
      snapshot: { name: "Clean oven", due_date: "2026-12-19", effort: 3, assignee_id: null, done: false, room: null, notes: null },
    });

  it("offers Restore on the deletion of a Chore that is still deleted", () => {
    const entries = activityEntries([deletion(2, "c1"), deletion(1, "c2")], members, new Set(["c1"]));
    expect(entries.map((e) => e.restore?.choreId)).toEqual(["c1", undefined]);
    expect(entries[0].restore?.choreName).toBe("Clean oven");
  });

  it("offers Restore only on a Chore's latest deletion, newest first", () => {
    const rows = [
      deletion(3, "c1"),
      row({ id: 2, kind: "chore_restored", summary: "Sam restored Clean oven", actorMemberId: SAM.id, choreId: "c1" }),
      deletion(1, "c1"),
    ];
    const entries = activityEntries(rows, members, new Set(["c1"]));
    expect(entries.map((e) => e.restore?.choreId)).toEqual(["c1", undefined, undefined]);
  });

  it("offers Restore on nothing but deletions", () => {
    const rows = [row({ id: 1, kind: "chore_added", summary: "Maya added Clean oven", choreId: "c1" })];
    expect(activityEntries(rows, members, new Set(["c1"]))[0].restore).toBeUndefined();
  });
});

describe("skipped Schedule occurrences", () => {
  it("offer Restore on a skip that took a still-deleted Chore off the board", () => {
    const rows = [
      row({ id: 2, kind: "occurrence_skipped", summary: "Sam skipped Bins on Mon 28 Dec, so it's off the board", actorMemberId: SAM.id, choreId: "c1", snapshot: { name: "Bins" } }),
      row({ id: 1, kind: "occurrence_skipped", summary: "Sam skipped Bins on Mon 4 Jan", actorMemberId: SAM.id }),
    ];
    const entries = activityEntries(rows, members, new Set(["c1"]));
    expect(entries.map((e) => e.restore)).toEqual([{ choreId: "c1", choreName: "Bins" }, undefined]);
  });
});

describe("groupByDay", () => {
  it("groups newest-first entries under Today, Yesterday and the full date", () => {
    const now = new Date(2026, 11, 17, 18, 0);
    const entries = [
      activityEntry(row({ id: 4, summary: "Maya completed Vacuum", createdAt: at(2026, 11, 17, 9, 40) }), members),
      activityEntry(row({ id: 3, summary: "Maya took Vacuum", createdAt: at(2026, 11, 17, 0, 5) }), members),
      activityEntry(row({ id: 2, summary: "Maya took Bins", createdAt: at(2026, 11, 16, 18, 15) }), members),
      activityEntry(row({ id: 1, summary: "Maya took Mop", createdAt: at(2026, 11, 14, 8, 30) }), members),
    ];
    const groups = groupByDay(entries, now);
    expect(groups.map((g) => [g.heading, g.entries.map((e) => e.id)])).toEqual([
      ["Today", [4, 3]],
      ["Yesterday", [2]],
      ["Monday 14 December", [1]],
    ]);
    expect(groups[1].entries[0].time).toBe("6:15 PM");
  });
});
