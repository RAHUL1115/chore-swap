import { describe, expect, it } from "vitest";
import { householdsView } from "./households";

const demo = { id: "d1", name: "Rahul's Demo household", isDemo: true, memberCount: 4 };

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
        },
      ],
      offerDemo: false,
    });
  });
});

describe("householdsView: Member count", () => {
  it("says 1 Member for a Household of one", () => {
    const view = householdsView([{ id: "h1", name: "Flat 2", isDemo: false, memberCount: 1 }]);
    expect(view.cards[0].membersLabel).toBe("1 Member");
  });
});

describe("householdsView: no Demo household", () => {
  it("offers to create a Demo household when the person has none", () => {
    expect(householdsView([])).toEqual({ cards: [], offerDemo: true });
    expect(householdsView([{ id: "h1", name: "Flat 2", isDemo: false, memberCount: 3 }]).offerDemo).toBe(true);
  });
});

describe("householdsView: order", () => {
  it("lists the Demo household first, then the rest by name", () => {
    const view = householdsView([
      { id: "b", name: "flat 2", isDemo: false, memberCount: 2 },
      { id: "a", name: "Allotment", isDemo: false, memberCount: 2 },
      demo,
    ]);
    expect(view.cards.map((c) => c.id)).toEqual(["d1", "a", "b"]);
  });
});
