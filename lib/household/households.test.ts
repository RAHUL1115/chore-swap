import { describe, expect, it } from "vitest";
import { checkHouseholdName, householdsView } from "./households";

const demo = { id: "d1", name: "Rahul's Demo household", isDemo: true, memberCount: 4, isAdmin: false };

describe("householdsView", () => {
  it("shows a Demo household with its name, Member count, badge and board link", () => {
    expect(householdsView([demo])).toEqual({
      cards: [
        {
          id: "d1",
          href: "/h/d1",
          name: "Rahul's Demo household",
          membersLabel: "4 Members",
          isDemo: true,
          isAdmin: false,
        },
      ],
      offerDemo: false,
    });
  });
});

describe("householdsView: Member count", () => {
  it("says 1 Member for a Household of one", () => {
    const view = householdsView([{ id: "h1", name: "Flat 2", isDemo: false, memberCount: 1, isAdmin: true }]);
    expect(view.cards[0].membersLabel).toBe("1 Member");
  });
});

describe("householdsView: no Demo household", () => {
  it("offers to create a Demo household when the person has none", () => {
    expect(householdsView([])).toEqual({ cards: [], offerDemo: true });
    expect(householdsView([{ id: "h1", name: "Flat 2", isDemo: false, memberCount: 3, isAdmin: false }]).offerDemo).toBe(true);
  });
});

describe("householdsView: order", () => {
  it("lists the Demo household first, then the rest by name", () => {
    const view = householdsView([
      { id: "b", name: "flat 2", isDemo: false, memberCount: 2, isAdmin: false },
      { id: "a", name: "Allotment", isDemo: false, memberCount: 2, isAdmin: false },
      demo,
    ]);
    expect(view.cards.map((c) => c.id)).toEqual(["d1", "a", "b"]);
  });
});

describe("householdsView: Admin mark", () => {
  it("marks the real Households the person is Admin of", () => {
    const view = householdsView([
      { id: "mine", name: "Flat 2", isDemo: false, memberCount: 3, isAdmin: true },
      { id: "theirs", name: "Flat 9", isDemo: false, memberCount: 2, isAdmin: false },
    ]);
    expect(view.cards.map((c) => [c.id, c.isAdmin])).toEqual([
      ["mine", true],
      ["theirs", false],
    ]);
  });

  it("never marks a Demo household", () => {
    expect(householdsView([{ ...demo, isAdmin: true }]).cards[0].isAdmin).toBe(false);
  });
});

describe("checkHouseholdName", () => {
  it("accepts a name and trims it", () => {
    expect(checkHouseholdName("  Flat 2  ")).toEqual({ ok: true, name: "Flat 2" });
  });

  it("asks for a name when it is blank", () => {
    expect(checkHouseholdName("   ")).toEqual({ ok: false, error: "Enter a name for the Household." });
  });

  it("allows 60 characters and refuses 61", () => {
    expect(checkHouseholdName("a".repeat(60)).ok).toBe(true);
    expect(checkHouseholdName("a".repeat(61))).toEqual({ ok: false, error: "Keep the name to 60 characters or fewer." });
  });

  it("counts characters as the database does, so 60 emoji fit", () => {
    expect(checkHouseholdName("🏠".repeat(60)).ok).toBe(true);
  });
});
