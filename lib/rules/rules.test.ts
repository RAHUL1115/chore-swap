import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  addDays,
  changesThatCancelRequest,
  choreInputSchema,
  displayNameSchema,
  ROOMS,
  swapNoteSchema,
  demoWeekStart,
  weekStart,
  eligibleRequestedChores,
  lightestLoad,
  swapEligibility,
  swapPreview,
  weeklyTotals,
  type EditableChore,
  type RuleChore,
} from "@/lib/rules";

function chore(
  overrides: Partial<RuleChore> & Pick<RuleChore, "id">,
): RuleChore {
  return {
    name: overrides.id,
    dueDate: "2026-12-16",
    effort: 1,
    assigneeId: null,
    done: false,
    deleted: false,
    ...overrides,
  };
}

const demoMembers = [
  { id: "maya", name: "Maya" },
  { id: "dev", name: "Dev" },
  { id: "priya", name: "Priya" },
  { id: "sam", name: "Sam" },
];

const DEMO_MONDAY = "2026-12-14";
const DAY = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as const;

/** The spec's "Sample data" table, laid out in the week starting `monday`. */
function sampleChores(monday: string): RuleChore[] {
  const rows: [string, string | null, keyof typeof DAY, 1 | 2 | 3, boolean][] =
    [
      ["Clean bathroom", "maya", "Sat", 3, false],
      ["Take out bins", "maya", "Fri", 1, false],
      ["Water plants", "maya", "Tue", 1, true],
      ["Grocery run", "maya", "Mon", 2, true],
      ["Vacuum", "dev", "Thu", 2, false],
      ["Wipe counters", "dev", "Fri", 1, false],
      ["Wash dishes", "dev", "Tue", 2, true],
      ["Wash towels", "dev", "Sun", 2, false],
      ["Mop kitchen", "priya", "Fri", 3, false],
      ["Take out recycling", "priya", "Mon", 1, true],
      ["Dust living room", "priya", "Wed", 1, false],
      ["Clean oven", "sam", "Sat", 3, false],
      ["Clean windows", "sam", "Thu", 2, false],
      ["Sweep balcony", "sam", "Mon", 1, false],
      ["Clean fridge", null, "Sun", 2, false],
      ["Descale kettle", null, "Thu", 1, false],
    ];
  return rows.map(([name, assigneeId, day, effort, done]) =>
    chore({
      id: name,
      name,
      assigneeId,
      effort,
      done,
      dueDate: addDays(monday, DAY[day]),
    }),
  );
}

const members = [
  { id: "maya", name: "Maya" },
  { id: "dev", name: "Dev" },
];

describe("weekly totals", () => {
  it("sums each Member's Effort for the Monday–Sunday week, split into done and to do", () => {
    const chores = [
      chore({ id: "a", assigneeId: "maya", effort: 3, dueDate: "2026-12-14" }),
      chore({
        id: "b",
        assigneeId: "maya",
        effort: 2,
        dueDate: "2026-12-20",
        done: true,
      }),
      chore({ id: "c", assigneeId: "maya", effort: 1, dueDate: "2026-12-13" }), // previous Sunday
      chore({ id: "d", assigneeId: "maya", effort: 1, dueDate: "2026-12-21" }), // next Monday
      chore({
        id: "e",
        assigneeId: "dev",
        effort: 2,
        dueDate: "2026-12-17",
        deleted: true,
      }),
    ];

    const totals = weeklyTotals(chores, members, "2026-12-17");

    expect(totals.byMember).toEqual({
      maya: { total: 5, done: 2, toDo: 3 },
      dev: { total: 0, done: 0, toDo: 0 },
    });
  });

  it("completing or undoing a Chore moves Effort between done and to do but leaves the total alone", () => {
    const todo = [chore({ id: "a", assigneeId: "dev", effort: 3 })];
    const done = [chore({ id: "a", assigneeId: "dev", effort: 3, done: true })];

    expect(weeklyTotals(todo, members, "2026-12-16").byMember.dev).toEqual({
      total: 3,
      done: 0,
      toDo: 3,
    });
    expect(weeklyTotals(done, members, "2026-12-16").byMember.dev).toEqual({
      total: 3,
      done: 3,
      toDo: 0,
    });
  });

  it("counts Unassigned chores' Effort separately from every Member", () => {
    const chores = [
      chore({ id: "a", effort: 2 }),
      chore({ id: "b", effort: 1, dueDate: "2026-12-20" }),
      chore({ id: "c", effort: 3, deleted: true }),
      chore({ id: "d", effort: 3, dueDate: "2026-12-21" }),
      chore({ id: "e", assigneeId: "maya", effort: 1 }),
    ];

    const totals = weeklyTotals(chores, members, "2026-12-14");

    expect(totals.unassigned).toBe(3);
    expect(totals.byMember.maya.total).toBe(1);
    expect(totals.byMember.dev.total).toBe(0);
  });

  it("gives the spec's sample-data totals: Maya 7, Dev 7, Priya 5, Sam 6, Unassigned 3", () => {
    const totals = weeklyTotals(
      sampleChores(DEMO_MONDAY),
      demoMembers,
      DEMO_MONDAY,
    );

    expect(
      Object.fromEntries(
        Object.entries(totals.byMember).map(([id, t]) => [id, t.total]),
      ),
    ).toEqual({
      maya: 7,
      dev: 7,
      priya: 5,
      sam: 6,
    });
    expect(totals.unassigned).toBe(3);
    expect(totals.byMember.maya).toEqual({ total: 7, done: 3, toDo: 4 });
  });
});

describe("lightest load", () => {
  it("names the one Member with the lowest Weekly total", () => {
    // Demo script step 1: assigning Clean fridge, the hint names Priya (5).
    const result = lightestLoad(
      sampleChores(DEMO_MONDAY),
      demoMembers,
      DEMO_MONDAY,
    );

    expect(result).toEqual({ memberIds: ["priya"], total: 5 });
  });

  it("returns every tied Member, in the order given, and picks nobody", () => {
    const chores = [
      chore({ id: "a", assigneeId: "maya", effort: 2 }),
      chore({ id: "b", assigneeId: "dev", effort: 3 }),
      chore({ id: "c", assigneeId: "sam", effort: 2 }),
    ];

    expect(lightestLoad(chores, demoMembers, "2026-12-16")).toEqual({
      memberIds: ["priya"],
      total: 0,
    });
    expect(
      lightestLoad(
        chores,
        [demoMembers[0], demoMembers[1], demoMembers[3]],
        "2026-12-16",
      ),
    ).toEqual({
      memberIds: ["maya", "sam"],
      total: 2,
    });
  });

  it("returns everyone when all loads are equal", () => {
    expect(lightestLoad([], members, "2026-12-16")).toEqual({
      memberIds: ["maya", "dev"],
      total: 0,
    });
  });

  it("can leave out the Chore being edited", () => {
    const chores = [
      chore({ id: "a", assigneeId: "maya", effort: 3 }),
      chore({ id: "b", assigneeId: "dev", effort: 1 }),
    ];

    expect(
      lightestLoad(chores, members, "2026-12-16", { excludeChoreId: "a" }),
    ).toEqual({
      memberIds: ["maya"],
      total: 0,
    });
  });

  it("returns nobody when there are no Members", () => {
    expect(lightestLoad([], [], "2026-12-16")).toEqual({
      memberIds: [],
      total: 0,
    });
  });
});

describe("swap eligibility", () => {
  const mine = chore({
    id: "mine",
    assigneeId: "maya",
    effort: 3,
    dueDate: "2026-12-19",
  });
  const theirs = chore({
    id: "theirs",
    assigneeId: "dev",
    effort: 2,
    dueDate: "2026-12-17",
  });

  it("allows two unfinished Chores of different Members in the same week", () => {
    expect(
      swapEligibility({
        offered: mine,
        requested: theirs,
        senderId: "maya",
        pendingRequests: [],
      }),
    ).toEqual({
      eligible: true,
      reasons: [],
    });
  });

  it("allows overdue Chores and uneven Effort", () => {
    // Today is Thursday 17 Dec; the requested Chore was due on Monday.
    const overdue = { ...theirs, dueDate: "2026-12-14", effort: 1 as const };

    expect(
      swapEligibility({
        offered: mine,
        requested: overdue,
        senderId: "maya",
        pendingRequests: [],
      }).eligible,
    ).toBe(true);
  });

  it.each([
    [
      "the sender isn't the offered Chore's Assignee",
      { senderId: "priya" },
      ["sender-not-assignee"],
    ],
    [
      "the offered Chore is done",
      { offered: { ...mine, done: true } },
      ["offered-done"],
    ],
    [
      "the requested Chore is done",
      { requested: { ...theirs, done: true } },
      ["requested-done"],
    ],
    [
      "the offered Chore is deleted",
      { offered: { ...mine, deleted: true } },
      ["offered-deleted"],
    ],
    [
      "the requested Chore is deleted",
      { requested: { ...theirs, deleted: true } },
      ["requested-deleted"],
    ],
    [
      "the requested Chore is unassigned",
      { requested: { ...theirs, assigneeId: null } },
      ["requested-unassigned"],
    ],
    [
      "both Chores have the same Assignee",
      { requested: { ...theirs, assigneeId: "maya" } },
      ["same-assignee"],
    ],
    [
      "the Chores are due in different weeks",
      { requested: { ...theirs, dueDate: "2026-12-21" } },
      ["different-weeks"],
    ],
    [
      "the offered Chore is already in a pending request",
      { pendingRequests: [{ offeredChoreId: "x", requestedChoreId: "mine" }] },
      ["offered-in-pending-request"],
    ],
    [
      "the requested Chore is already in a pending request",
      {
        pendingRequests: [{ offeredChoreId: "theirs", requestedChoreId: "y" }],
      },
      ["requested-in-pending-request"],
    ],
  ] as const)("refuses when %s", (_label, change, reasons) => {
    const input = {
      offered: mine,
      requested: theirs,
      senderId: "maya",
      pendingRequests: [],
      ...change,
    };

    expect(swapEligibility(input)).toEqual({ eligible: false, reasons });
  });

  it("returns every reason at once", () => {
    const result = swapEligibility({
      offered: { ...mine, done: true },
      requested: { ...theirs, done: true, dueDate: "2026-12-28" },
      senderId: "maya",
      pendingRequests: [{ offeredChoreId: "mine", requestedChoreId: "theirs" }],
    });

    expect(result.eligible).toBe(false);
    expect([...result.reasons].sort()).toEqual(
      [
        "different-weeks",
        "offered-done",
        "offered-in-pending-request",
        "requested-done",
        "requested-in-pending-request",
      ].sort(),
    );
  });

  it("lists only the eligible Chores to ask for in exchange", () => {
    const chores = sampleChores(DEMO_MONDAY);
    const cleanBathroom = chores.find((c) => c.name === "Clean bathroom")!;
    const pending = [
      {
        offeredChoreId: chores.find((c) => c.name === "Clean oven")!.id,
        requestedChoreId: chores.find((c) => c.name === "Wash towels")!.id,
      },
    ];

    const names = eligibleRequestedChores(
      cleanBathroom,
      chores,
      "maya",
      pending,
    ).map((c) => c.name);

    expect(names.sort()).toEqual(
      [
        "Vacuum",
        "Wipe counters",
        "Mop kitchen",
        "Dust living room",
        "Clean windows",
        "Sweep balcony",
      ].sort(),
    );
  });
});

describe("before/after preview", () => {
  const byName = (chores: RuleChore[], name: string) =>
    chores.find((c) => c.name === name)!;

  it("shows an uneven swap's effect: demo step 2, Maya 7 → 6 and Dev 7 → 8", () => {
    const chores = sampleChores(DEMO_MONDAY);

    expect(
      swapPreview(
        chores,
        byName(chores, "Clean bathroom"),
        byName(chores, "Vacuum"),
      ),
    ).toEqual({
      sender: { memberId: "maya", before: 7, after: 6 },
      recipient: { memberId: "dev", before: 7, after: 8 },
    });
  });

  it("matches the sample history's accepted swap: Sam 7 → 6, Priya 4 → 5", () => {
    // Before that swap, Sam had Mop kitchen and Priya had Clean windows.
    const chores = sampleChores(DEMO_MONDAY).map((c) =>
      c.name === "Mop kitchen"
        ? { ...c, assigneeId: "sam" }
        : c.name === "Clean windows"
          ? { ...c, assigneeId: "priya" }
          : c,
    );

    expect(
      swapPreview(
        chores,
        byName(chores, "Mop kitchen"),
        byName(chores, "Clean windows"),
      ),
    ).toEqual({
      sender: { memberId: "sam", before: 7, after: 6 },
      recipient: { memberId: "priya", before: 4, after: 5 },
    });
  });

  it("shows no change for an even swap", () => {
    const chores = sampleChores(DEMO_MONDAY);

    expect(
      swapPreview(
        chores,
        byName(chores, "Grocery run"),
        byName(chores, "Vacuum"),
      ),
    ).toEqual({
      sender: { memberId: "maya", before: 7, after: 7 },
      recipient: { memberId: "dev", before: 7, after: 7 },
    });
  });
});

describe("an edit that would cancel a pending request", () => {
  const original: EditableChore = {
    name: "Vacuum",
    dueDate: "2026-12-17",
    effort: 2,
    room: "Living room",
    notes: "under the sofa",
  };

  it.each([
    ["name", { name: "Vacuum upstairs" }],
    ["dueDate", { dueDate: "2026-12-18" }],
    ["effort", { effort: 3 as const }],
  ] as const)("is detected when the %s changes", (field, change) => {
    expect(
      changesThatCancelRequest(original, { ...original, ...change }),
    ).toEqual([field]);
  });

  it("lists every cancelling change together", () => {
    expect(
      changesThatCancelRequest(original, {
        ...original,
        name: "Hoover",
        dueDate: "2026-12-19",
        effort: 1,
      }),
    ).toEqual(["name", "dueDate", "effort"]);
  });

  it("is not triggered by changes to only the Room or notes", () => {
    expect(
      changesThatCancelRequest(original, {
        ...original,
        room: "Bedroom",
        notes: null,
      }),
    ).toEqual([]);
  });

  it("is not triggered when nothing changes", () => {
    expect(changesThatCancelRequest(original, { ...original })).toEqual([]);
  });
});

describe("weeks", () => {
  it("run Monday to Sunday, across month and year ends", () => {
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
    expect(weekStart("2026-12-20")).toBe("2026-12-14");
    expect(weekStart("2027-01-03")).toBe("2026-12-28");
    expect(weekStart("2026-03-01")).toBe("2026-02-23");
  });

  it.each(["Pacific/Kiritimati", "America/Los_Angeles", "UTC"])(
    "don't depend on the machine's time zone (%s)",
    (tz) => {
      const saved = process.env.TZ;
      process.env.TZ = tz;
      try {
        expect(weekStart("2026-12-20")).toBe("2026-12-14");
        expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
        expect(demoWeekStart("2026-12-17")).toBe("2026-12-14");
      } finally {
        process.env.TZ = saved;
      }
    },
  );

  it("rejects strings that aren't real dates", () => {
    expect(() => weekStart("2026-02-30")).toThrow();
    expect(() => weekStart("17/12/2026")).toThrow();
  });
});

describe("demo week", () => {
  it.each([
    ["Monday", "2026-12-14", "2026-12-14"],
    ["Tuesday", "2026-12-15", "2026-12-14"],
    ["Wednesday", "2026-12-16", "2026-12-14"],
    ["Thursday", "2026-12-17", "2026-12-14"],
    ["Friday", "2026-12-18", "2026-12-21"],
    ["Saturday", "2026-12-19", "2026-12-21"],
    ["Sunday", "2026-12-20", "2026-12-21"],
  ])("created on a %s (%s) starts on %s", (_day, today, monday) => {
    expect(demoWeekStart(today)).toBe(monday);
  });

  it("gives the same totals whatever day the demo is created", () => {
    for (const today of [
      "2026-12-14",
      "2026-12-17",
      "2026-12-18",
      "2026-12-20",
    ]) {
      const monday = demoWeekStart(today);
      const totals = weeklyTotals(sampleChores(monday), demoMembers, monday);
      expect([
        totals.byMember.maya.total,
        totals.byMember.dev.total,
        totals.byMember.priya.total,
        totals.byMember.sam.total,
        totals.unassigned,
      ]).toEqual([7, 7, 5, 6, 3]);
    }
  });
});

describe("input schemas", () => {
  const today = "2026-12-17"; // Thursday; This week is 14–20 Dec, Next week 21–27 Dec.
  const valid = {
    name: "  Clean fridge  ",
    room: "Kitchen",
    notes: "",
    effort: 2,
    dueDate: "2026-12-20",
  };
  const errorsFor = (input: unknown) => {
    const result = choreInputSchema(today).safeParse(input);
    return result.success ? {} : z.flattenError(result.error).fieldErrors;
  };

  it("accepts a valid Chore, trimming the name and treating blank optional fields as empty", () => {
    expect(choreInputSchema(today).parse(valid)).toEqual({
      name: "Clean fridge",
      room: "Kitchen",
      notes: null,
      effort: 2,
      dueDate: "2026-12-20",
    });
    expect(
      choreInputSchema(today).parse({ ...valid, room: "", notes: undefined }),
    ).toMatchObject({
      room: null,
      notes: null,
    });
  });

  it("accepts Effort sent as form text", () => {
    expect(
      choreInputSchema(today).parse({ ...valid, effort: "3" }).effort,
    ).toBe(3);
  });

  it("limits the name to 1–60 characters after trimming", () => {
    expect(errorsFor({ ...valid, name: "   " }).name).toHaveLength(1);
    expect(errorsFor({ ...valid, name: "x".repeat(61) }).name).toHaveLength(1);
    expect(
      errorsFor({ ...valid, name: ` ${"x".repeat(60)} ` }).name,
    ).toBeUndefined();
  });

  it("only accepts a Room from the list", () => {
    expect(ROOMS).toEqual([
      "Kitchen",
      "Bathroom",
      "Living room",
      "Bedroom",
      "Outdoors",
      "Other",
    ]);
    expect(errorsFor({ ...valid, room: "Garage" }).room).toHaveLength(1);
  });

  it("limits notes to 200 characters", () => {
    expect(errorsFor({ ...valid, notes: "x".repeat(201) }).notes).toHaveLength(
      1,
    );
    expect(
      errorsFor({ ...valid, notes: "x".repeat(200) }).notes,
    ).toBeUndefined();
  });

  it.each([0, 4, 1.5, "", "heavy"])("refuses Effort %j", (effort) => {
    expect(errorsFor({ ...valid, effort }).effort).toHaveLength(1);
  });

  it.each([
    ["Monday of This week", "2026-12-14", true],
    ["Sunday of Next week", "2026-12-27", true],
    ["Sunday of last week", "2026-12-13", false],
    ["Monday of the week after next", "2026-12-28", false],
    ["an impossible date", "2026-02-30", false],
    ["a date in another format", "20/12/2026", false],
  ])("for the due date, %s (%s) is accepted: %s", (_label, dueDate, ok) => {
    expect(errorsFor({ ...valid, dueDate }).dueDate === undefined).toBe(ok);
  });

  it("limits a swap note to 200 characters, and a blank note is no note", () => {
    expect(swapNoteSchema.parse("  ")).toBeNull();
    expect(swapNoteSchema.parse(undefined)).toBeNull();
    expect(swapNoteSchema.parse(" Away Saturday ")).toBe("Away Saturday");
    expect(swapNoteSchema.safeParse("x".repeat(201)).success).toBe(false);
  });

  it("limits a display name to 1–30 characters after trimming", () => {
    expect(displayNameSchema.parse("  Maya ")).toBe("Maya");
    expect(displayNameSchema.safeParse("  ").success).toBe(false);
    expect(displayNameSchema.safeParse("x".repeat(31)).success).toBe(false);
    expect(displayNameSchema.safeParse("x".repeat(30)).success).toBe(true);
  });
});
