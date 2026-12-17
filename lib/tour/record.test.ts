import { describe, expect, it } from "vitest";
import { claimTour, parseTourRecord, releaseTour, runsHere, serializeTourRecord, setTourState } from "./record";

const inProgress = { status: "in-progress", step: "ask-dev" } as const;

describe("tour record: which tab runs the tour", () => {
  it("reads nothing, or anything unreadable, as not started and unowned", () => {
    expect(parseTourRecord(null)).toEqual({ state: { status: "not-started" }, owner: null });
    expect(parseTourRecord("{oops")).toEqual({ state: { status: "not-started" }, owner: null });
  });

  it("round-trips the state and its owning tab", () => {
    const record = { state: inProgress, owner: "tab-a" };
    expect(parseTourRecord(serializeTourRecord(record))).toEqual(record);
  });

  it("runs only in the tab that owns it, and only while in progress", () => {
    const record = { state: inProgress, owner: "tab-a" };
    expect(runsHere(record, "tab-a")).toBe(true);
    expect(runsHere(record, "tab-b")).toBe(false);
    expect(runsHere({ state: { status: "skipped" }, owner: "tab-a" }, "tab-a")).toBe(false);
  });

  it("starting or replaying makes this tab the owner, taking it from another tab", () => {
    const record = setTourState({ status: "in-progress", step: "welcome" }, "tab-b");
    expect(record.owner).toBe("tab-b");
    expect(runsHere(record, "tab-a")).toBe(false);
  });

  it("a finished or skipped tour has no owner", () => {
    expect(setTourState({ status: "finished" }, "tab-a").owner).toBeNull();
    expect(setTourState({ status: "skipped" }, "tab-a").owner).toBeNull();
  });

  it("moving on a step keeps the same owner", () => {
    expect(setTourState({ status: "in-progress", step: "switch-to-dev" }, "tab-a")).toEqual({
      state: { status: "in-progress", step: "switch-to-dev" },
      owner: "tab-a",
    });
  });

  it("a closing owner lets go, and another tab may then claim the tour", () => {
    const released = releaseTour({ state: inProgress, owner: "tab-a" }, "tab-a");
    expect(released.owner).toBeNull();
    expect(claimTour(released, "tab-b").owner).toBe("tab-b");
  });

  it("a tab can't let go of, or claim, a tour another tab owns", () => {
    const record = { state: inProgress, owner: "tab-a" };
    expect(releaseTour(record, "tab-b")).toBe(record);
    expect(claimTour(record, "tab-b")).toBe(record);
  });

  it("there's nothing to claim once the tour is over", () => {
    const record = { state: { status: "finished" } as const, owner: null };
    expect(claimTour(record, "tab-b")).toBe(record);
  });
});
