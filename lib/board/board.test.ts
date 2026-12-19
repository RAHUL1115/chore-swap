import { describe, expect, it } from "vitest";
import { buildBoard, type BoardChore, type BoardInput, type BoardMember } from "@/lib/board";

const maya: BoardMember = { id: "maya", displayName: "Maya", colour: "m1" };
const dev: BoardMember = { id: "dev", displayName: "Dev", colour: "m2" };
const members = [maya, dev];

// Thursday 17 Dec 2026; this week is 14–20 Dec, next week 21–27 Dec.
const TODAY = "2026-12-17";
const THIS_WEEK = "2026-12-14";

function chore(o: Partial<BoardChore> & Pick<BoardChore, "id">): BoardChore {
  return {
    name: o.id,
    dueDate: TODAY,
    effort: 1,
    assigneeId: "maya",
    done: false,
    room: null,
    notes: null,
    ...o,
  };
}

function board(over: Partial<BoardInput>) {
  return buildBoard({
    chores: [],
    members,
    pendingRequests: [],
    actingMemberId: "maya",
    today: TODAY,
    weekStart: THIS_WEEK,
    whose: "everyone",
    status: "all",
    isDemo: false,
    ...over,
  });
}

describe("board grouped by day", () => {
  it("groups the week's assigned Chores by due date in date order, and leaves other weeks out", () => {
    const b = board({
      chores: [
        chore({ id: "sat", dueDate: "2026-12-19" }),
        chore({ id: "mon", dueDate: "2026-12-14", assigneeId: "dev" }),
        chore({ id: "sat2", dueDate: "2026-12-19", assigneeId: "dev" }),
        chore({ id: "nextweek", dueDate: "2026-12-21" }),
      ],
    });

    expect(b.days.map((d) => [d.date, d.label.weekday, d.label.day, d.rows.map((r) => r.chore.id)])).toEqual([
      ["2026-12-14", "Mon", 14, ["mon"]],
      ["2026-12-19", "Sat", 19, ["sat", "sat2"]],
    ]);
  });
});

describe("Unassigned group", () => {
  it("puts the week's Unassigned chores in their own group with their Effort counted apart", () => {
    const b = board({
      chores: [
        chore({ id: "fridge", assigneeId: null, effort: 2, dueDate: "2026-12-20" }),
        chore({ id: "kettle", assigneeId: null, effort: 1, dueDate: "2026-12-17" }),
        chore({ id: "later", assigneeId: null, effort: 3, dueDate: "2026-12-22" }),
        chore({ id: "mine", effort: 3 }),
      ],
    });

    expect(b.unassigned.rows.map((r) => r.chore.id)).toEqual(["kettle", "fridge"]);
    expect(b.unassigned.effort).toBe(3);
    expect(b.days.flatMap((d) => d.rows.map((r) => r.chore.id))).toEqual(["mine"]);
  });
});

describe("filters", () => {
  const chores = [
    chore({ id: "my-todo" }),
    chore({ id: "my-done", done: true }),
    chore({ id: "dev-todo", assigneeId: "dev" }),
    chore({ id: "dev-done", assigneeId: "dev", done: true }),
    chore({ id: "open", assigneeId: null }),
  ];
  const ids = (b: ReturnType<typeof board>) => [
    ...b.days.flatMap((d) => d.rows.map((r) => r.chore.id)),
    ...b.unassigned.rows.map((r) => r.chore.id),
  ];

  it("Mine shows only the acting Member's Chores, without the Unassigned group", () => {
    expect(ids(board({ chores, whose: "mine" }))).toEqual(["my-todo", "my-done"]);
  });

  it("To do hides finished Chores and Done shows only finished ones", () => {
    expect(ids(board({ chores, status: "todo" }))).toEqual(["my-todo", "dev-todo", "open"]);
    expect(ids(board({ chores, status: "done" }))).toEqual(["my-done", "dev-done"]);
    expect(ids(board({ chores, whose: "mine", status: "done" }))).toEqual(["my-done"]);
  });

  it("keeps the Unassigned group's Effort for the whole week whatever the filters", () => {
    expect(
      board({ chores: [...chores, chore({ id: "x", assigneeId: null, effort: 3 })], status: "done" }).unassigned.effort,
    ).toBe(4);
  });
});

describe("chore rows", () => {
  const rowOf = (b: ReturnType<typeof board>, id: string) =>
    [...b.days.flatMap((d) => d.rows), ...b.unassigned.rows].find((r) => r.chore.id === id)!;

  it("marks unfinished Chores due before today as overdue, but not done or later ones", () => {
    const b = board({
      chores: [
        chore({ id: "late", dueDate: "2026-12-16" }),
        chore({ id: "late-done", dueDate: "2026-12-16", done: true }),
        chore({ id: "today" }),
        chore({ id: "late-open", dueDate: "2026-12-15", assigneeId: null }),
      ],
    });
    expect(["late", "late-done", "today", "late-open"].map((id) => rowOf(b, id).overdue)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it("shows 'Needs your reply' to the recipient on both Chores and 'Swap pending' to everyone else", () => {
    const chores = [chore({ id: "oven", assigneeId: "dev" }), chore({ id: "towels" }), chore({ id: "free" })];
    const pendingRequests = [
      { id: "r1", kind: "swap" as const, senderId: "dev", recipientId: "maya", offeredChoreId: "oven", requestedChoreId: "towels" },
    ];

    const asRecipient = board({ chores, pendingRequests, actingMemberId: "maya" });
    expect(rowOf(asRecipient, "oven").badge).toEqual({ kind: "needs-reply", requestId: "r1" });
    expect(rowOf(asRecipient, "towels").badge).toEqual({ kind: "needs-reply", requestId: "r1" });
    expect(rowOf(asRecipient, "free").badge).toBeNull();

    const asSender = board({ chores, pendingRequests, actingMemberId: "dev" });
    expect(rowOf(asSender, "oven").badge).toEqual({ kind: "swap-pending", requestId: "r1" });
    expect(rowOf(asSender, "towels").badge).toEqual({ kind: "swap-pending", requestId: "r1" });
  });

  it("shows 'Cover pending' on a Chore in a Cover request to all but the recipient", () => {
    const chores = [chore({ id: "bins" }), chore({ id: "free" })];
    const pendingRequests = [
      { id: "c1", kind: "cover" as const, senderId: "maya", recipientId: "dev", offeredChoreId: "bins", requestedChoreId: null },
    ];
    expect(rowOf(board({ chores, pendingRequests, actingMemberId: "maya" }), "bins").badge).toEqual({
      kind: "cover-pending",
      requestId: "c1",
    });
    expect(rowOf(board({ chores, pendingRequests, actingMemberId: "dev" }), "bins").badge).toEqual({
      kind: "needs-reply",
      requestId: "c1",
    });
    expect(rowOf(board({ chores, pendingRequests, actingMemberId: "maya" }), "free").badge).toBeNull();
  });

  it("lets only the Assignee complete or undo, and names the Assignee", () => {
    const b = board({
      chores: [
        chore({ id: "mine" }),
        chore({ id: "devs", assigneeId: "dev" }),
        chore({ id: "open", assigneeId: null }),
      ],
    });
    expect(rowOf(b, "mine")).toMatchObject({ canComplete: true, isMine: true, assignee: maya });
    expect(rowOf(b, "devs")).toMatchObject({ canComplete: false, isMine: false, assignee: dev });
    expect(rowOf(b, "open")).toMatchObject({ canComplete: false, isMine: false, assignee: null });
  });
});

describe("workload and progress", () => {
  it("gives every Member's Weekly total split into done and to do, plus the week's progress", () => {
    const b = board({
      chores: [
        chore({ id: "a", effort: 3 }),
        chore({ id: "b", effort: 2, done: true }),
        chore({ id: "c", assigneeId: null, effort: 2 }),
        chore({ id: "d", dueDate: "2026-12-21", effort: 3 }),
      ],
      whose: "mine",
      status: "done",
    });
    expect(b.workload).toEqual([
      { member: maya, total: 5, done: 2, toDo: 3 },
      { member: dev, total: 0, done: 0, toDo: 0 },
    ]);
    expect(b.progress).toEqual({ done: 1, count: 3, effortAssigned: 5 });
  });
  it("leaves a Former Member out of the workload unless they have Chores in the week, and keeps their name on them", () => {
    const sam: BoardMember = { id: "sam", displayName: "Sam", colour: "m3", former: true };
    const quiet = board({ members: [maya, dev, sam] });
    expect(quiet.workload.map((w) => w.member.id)).toEqual(["maya", "dev"]);

    const busy = board({ members: [maya, dev, sam], chores: [chore({ id: "a", assigneeId: "sam", done: true, effort: 2 })] });
    expect(busy.workload.map((w) => w.member.id)).toEqual(["maya", "dev", "sam"]);
    expect(busy.days[0].rows[0].assignee?.displayName).toBe("Sam");
  });

  it("doesn't count a Former Member as someone who has joined", () => {
    const sam: BoardMember = { id: "sam", displayName: "Sam", colour: "m3", former: true };
    expect(board({ members: [maya, sam] }).empty).toBe("new-household");
  });
});

describe("empty states", () => {
  it("prompts a new Household's only Member to invite people and add Chores", () => {
    expect(board({ members: [maya] }).empty).toBe("new-household");
  });

  it("shows the ordinary empty week once someone has joined, a Chore exists, or in a Demo household", () => {
    expect(board({ members: [maya, dev] }).empty).toBe("empty-week");
    expect(board({ members: [maya], chores: [chore({ id: "later", dueDate: "2026-12-22" })] }).empty).toBe(
      "empty-week",
    );
    expect(board({ members: [maya], isDemo: true }).empty).toBe("empty-week");
  });

  it("says the week is empty when nothing is due in it", () => {
    expect(board({ chores: [chore({ id: "later", dueDate: "2026-12-22" })] }).empty).toBe("empty-week");
  });

  it("says you're all clear when Mine has nothing left", () => {
    const chores = [chore({ id: "devs", assigneeId: "dev" }), chore({ id: "done", done: true })];
    expect(board({ chores, whose: "mine", status: "todo" }).empty).toBe("mine-clear");
  });

  it("says nothing matches when other filters leave nothing", () => {
    expect(board({ chores: [chore({ id: "a" })], status: "done" }).empty).toBe("no-match");
  });

  it("celebrates when every Chore in the week is done, and shows no empty state while something is shown", () => {
    const allDone = board({
      chores: [chore({ id: "a", done: true }), chore({ id: "b", assigneeId: "dev", done: true })],
    });
    expect(allDone).toMatchObject({ allDone: true, empty: null });
    const open = board({ chores: [chore({ id: "a", done: true }), chore({ id: "b", assigneeId: null })] });
    expect(open).toMatchObject({ allDone: false, empty: null });
  });
});
