import { describe, expect, it } from "vitest";
import { choreHooks, pageFromPath, requestHook, tourFacts, type FactsRequest } from "./facts";

const members = [
  { id: "m-you", demoSlot: "you" as const },
  { id: "m-dev", demoSlot: "dev" as const },
  { id: "m-priya", demoSlot: "priya" as const },
  { id: "m-sam", demoSlot: "sam" as const },
];

const request = (over: Partial<FactsRequest> = {}): FactsRequest => ({
  senderId: "m-priya",
  recipientId: "m-you",
  offered: { name: "Mop kitchen" },
  requested: { name: "Take out bins" },
  status: "pending",
  ...over,
});

describe("tour facts", () => {
  it("knows which page of the Household is showing", () => {
    expect(pageFromPath("/h/abc", "abc")).toBe("board");
    expect(pageFromPath("/h/abc/", "abc")).toBe("board");
    expect(pageFromPath("/h/abc/requests", "abc")).toBe("requests");
    expect(pageFromPath("/h/abc/activity", "abc")).toBe("activity");
    expect(pageFromPath("/households", "abc")).toBe("households");
  });

  it("describes the acting Demo member and every request by demo slot and Chore name", () => {
    const facts = tourFacts({
      pathname: "/h/abc/requests",
      householdId: "abc",
      members,
      actingId: "m-dev",
      requests: [request(), request({ senderId: "m-you", recipientId: "m-dev", offered: { name: "Clean bathroom" }, requested: { name: "Vacuum" }, status: "accepted" })],
    });
    expect(facts).toEqual({
      page: "requests",
      acting: "dev",
      requests: [
        { from: "priya", to: "you", offered: "Mop kitchen", requested: "Take out bins", status: "pending" },
        { from: "you", to: "dev", offered: "Clean bathroom", requested: "Vacuum", status: "accepted" },
      ],
    });
  });

  it("has no facts while nobody is acting or the page isn't one the tour knows", () => {
    expect(tourFacts({ pathname: "/h/abc", householdId: "abc", members, actingId: null, requests: [] })).toBeNull();
    expect(tourFacts({ pathname: "/h/abc/settings", householdId: "abc", members, actingId: "m-you", requests: [] })).toBeNull();
  });

  it("leaves out requests from Members without a demo slot", () => {
    const facts = tourFacts({ pathname: "/h/abc", householdId: "abc", members, actingId: "m-you", requests: [request({ senderId: "someone-else" })] });
    expect(facts?.requests).toEqual([]);
  });
});

describe("tour hooks on real controls", () => {
  it("marks Priya's pending request and your pending request to Dev, nothing else", () => {
    expect(requestHook(request(), members)).toBe("priya-request");
    expect(requestHook(request({ status: "declined" }), members)).toBeNull();
    const toDev = request({ senderId: "m-you", recipientId: "m-dev", offered: { name: "Clean bathroom" }, requested: { name: "Vacuum" } });
    expect(requestHook(toDev, members)).toBe("your-request");
    expect(requestHook({ ...toDev, status: "accepted" }, members)).toBeNull();
    expect(requestHook(request({ senderId: "m-sam", recipientId: "m-dev" }), members)).toBeNull();
  });

  it("marks your first Chore, and your Clean bathroom as the one to swap", () => {
    const rows = [
      { chore: { id: "c1", name: "Vacuum", assigneeId: "m-dev", done: false } },
      { chore: { id: "c2", name: "Take out bins", assigneeId: "m-you", done: false } },
      { chore: { id: "c3", name: "Clean bathroom", assigneeId: "m-you", done: false } },
      { chore: { id: "c4", name: "Clean bathroom", assigneeId: "m-priya", done: false } },
    ];
    expect(choreHooks(rows, members)).toEqual({ c2: "your-chores", c3: "ask-to-swap" });
  });

  it("prefers a Chore of yours that's still to do, so ticking it makes sense", () => {
    const rows = [
      { chore: { id: "c1", name: "Grocery run", assigneeId: "m-you", done: true } },
      { chore: { id: "c2", name: "Take out bins", assigneeId: "m-you", done: false } },
    ];
    expect(choreHooks(rows, members)).toEqual({ c2: "your-chores" });
  });

  it("one Chore can carry both marks when your Clean bathroom comes first", () => {
    const rows = [{ chore: { id: "c3", name: "Clean bathroom", assigneeId: "m-you", done: false } }];
    expect(choreHooks(rows, members)).toEqual({ c3: "your-chores ask-to-swap" });
  });

  it("a done Clean bathroom can't be swapped, so it isn't marked for the swap", () => {
    const rows = [{ chore: { id: "c3", name: "Clean bathroom", assigneeId: "m-you", done: true } }];
    expect(choreHooks(rows, members)).toEqual({ c3: "your-chores" });
  });
});
