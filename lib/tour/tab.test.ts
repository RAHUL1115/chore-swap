import { describe, expect, it } from "vitest";
import { tabHello, tabReply, takesNewId } from "./tab";

// Two page loads that share a tab id, as a duplicated browser tab does (it copies sessionStorage).
const original = { tab: "tab-a", load: "load-1" };
const duplicate = { tab: "tab-a", load: "load-2" };
const other = { tab: "tab-b", load: "load-3" };

describe("telling a duplicated tab apart", () => {
  it("a live tab with the same id answers a new tab's hello, and the new tab takes a new id", () => {
    const reply = tabReply(tabHello(duplicate), original);
    expect(reply).not.toBeNull();
    expect(takesNewId(reply, duplicate)).toBe(true);
    // The tab that was there first keeps its id.
    expect(takesNewId(reply, original)).toBe(false);
  });

  it("a tab with another id doesn't answer", () => {
    expect(tabReply(tabHello(duplicate), other)).toBeNull();
  });

  it("a tab doesn't answer its own hello (a reload keeps its id)", () => {
    expect(tabReply(tabHello(original), original)).toBeNull();
  });

  it("ignores anything that isn't a tab message", () => {
    expect(tabReply(null, original)).toBeNull();
    expect(tabReply({ kind: "hello" }, original)).toBeNull();
    expect(takesNewId("mine", duplicate)).toBe(false);
    expect(takesNewId({ kind: "mine", tab: "tab-a", to: "load-9" }, duplicate)).toBe(false);
  });
});
