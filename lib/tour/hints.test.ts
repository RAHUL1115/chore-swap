import { describe, expect, it } from "vitest";
import { waitingHint } from "./hints";

const names = { you: "Asha", dev: "Dev", priya: "Priya", sam: "Sam" };

describe("the hint when a step needs you somewhere else", () => {
  it("points to the page the step happens on", () => {
    expect(waitingHint({ page: "requests" }, { names, acting: "you" })).toEqual({
      text: "This step happens on Requests.",
      action: "Go to Requests",
    });
    expect(waitingHint({ page: "board" }, { names, acting: "you" })).toEqual({
      text: "This step happens on the board.",
      action: "Go to the board",
    });
  });

  it("offers to switch person, and calls switching back to you by your name", () => {
    expect(waitingHint({ acting: "dev" }, { names, acting: "you" })).toEqual({
      text: "You're viewing as Asha. This step is for Dev.",
      action: "Switch to Dev",
    });
    expect(waitingHint({ acting: "you" }, { names, acting: "dev" })).toEqual({
      text: "You're viewing as Dev. This step is for you.",
      action: "Switch back to Asha",
    });
  });

  it("does both at once when both are needed", () => {
    expect(waitingHint({ page: "requests", acting: "dev" }, { names, acting: "you" })).toEqual({
      text: "This step happens on Requests, viewing as Dev.",
      action: "Take me there",
    });
  });
});
