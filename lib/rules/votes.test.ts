import { describe, expect, it } from "vitest";
import { removalAllowed, voteTally, votesNeeded } from "@/lib/rules";

describe("votes needed", () => {
  it("needs more than half of the current Members for a time zone change", () => {
    expect(votesNeeded("time_zone", 1)).toBe(1);
    expect(votesNeeded("time_zone", 2)).toBe(2);
    expect(votesNeeded("time_zone", 3)).toBe(2);
    expect(votesNeeded("time_zone", 4)).toBe(3);
    expect(votesNeeded("time_zone", 5)).toBe(3);
  });

  it("needs more than half of the other Members for a removal: both others of three, two of the three others of four", () => {
    // The count passed is the eligible voters, i.e. the Members other than the subject.
    expect(votesNeeded("removal", 2)).toBe(2);
    expect(votesNeeded("removal", 3)).toBe(2);
    expect(votesNeeded("removal", 4)).toBe(3);
  });

  it("needs every current Member to archive or restore; a sole Member acts alone", () => {
    expect(votesNeeded("archive", 1)).toBe(1);
    expect(votesNeeded("archive", 3)).toBe(3);
    expect(votesNeeded("restore", 2)).toBe(2);
  });
});

describe("removal allowed", () => {
  it("never lets one of two Members remove the other", () => {
    expect(removalAllowed(2)).toBe(false);
    expect(removalAllowed(1)).toBe(false);
  });
  it("allows removal from three Members up", () => {
    expect(removalAllowed(3)).toBe(true);
    expect(removalAllowed(4)).toBe(true);
  });
});

describe("vote tally", () => {
  it("passes once the yes votes reach the number needed", () => {
    expect(voteTally({ needed: 2, voters: 3, yes: 2, no: 0 })).toBe("passed");
  });
  it("stays open while enough voters haven't voted; silence is never a yes", () => {
    expect(voteTally({ needed: 2, voters: 3, yes: 1, no: 0 })).toBe("open");
    expect(voteTally({ needed: 2, voters: 3, yes: 1, no: 1 })).toBe("open");
  });
  it("fails once the remaining voters can't reach the number needed", () => {
    expect(voteTally({ needed: 2, voters: 2, yes: 1, no: 1 })).toBe("rejected");
    expect(voteTally({ needed: 3, voters: 3, yes: 0, no: 1 })).toBe("rejected");
  });
});
