import { describe, expect, it } from "vitest";
import { canInvite, checkHouseholdName, householdsView } from "./households";

const demo = { id: "d1", name: "Rahul's Demo household", isDemo: true, memberCount: 4, pendingInviteCount: 0 };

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
          pendingInvitesLabel: null,
        },
      ],
      offerDemo: false,
    });
  });
});

describe("householdsView: Member count", () => {
  it("says 1 Member for a Household of one", () => {
    const view = householdsView([{ id: "h1", name: "Flat 2", isDemo: false, memberCount: 1, pendingInviteCount: 0 }]);
    expect(view.cards[0].membersLabel).toBe("1 Member");
  });
});

describe("householdsView: no Demo household", () => {
  it("offers to create a Demo household when the person has none", () => {
    expect(householdsView([])).toEqual({ cards: [], offerDemo: true });
    expect(householdsView([{ id: "h1", name: "Flat 2", isDemo: false, memberCount: 3, pendingInviteCount: 0 }]).offerDemo).toBe(true);
  });
});

describe("householdsView: order", () => {
  it("lists the Demo household first, then the rest by name", () => {
    const view = householdsView([
      { id: "b", name: "flat 2", isDemo: false, memberCount: 2, pendingInviteCount: 0 },
      { id: "a", name: "Allotment", isDemo: false, memberCount: 2, pendingInviteCount: 0 },
      demo,
    ]);
    expect(view.cards.map((c) => c.id)).toEqual(["d1", "a", "b"]);
  });
});

describe("householdsView: pending Invites", () => {
  const flat = { id: "h1", name: "Flat 2", isDemo: false, memberCount: 2 };

  it("tells the person how many of their own Invites are pending, and nothing when there are none", () => {
    const label = (pendingInviteCount: number) =>
      householdsView([{ ...flat, pendingInviteCount }]).cards[0].pendingInvitesLabel;
    expect(label(2)).toBe("2 pending Invites");
    expect(label(1)).toBe("1 pending Invite");
    expect(label(0)).toBeNull();
  });

  it("shows no count on a Demo household", () => {
    expect(householdsView([{ ...demo, pendingInviteCount: 3 }]).cards[0].pendingInvitesLabel).toBeNull();
  });
});

describe("canInvite", () => {
  it("is true for any Member of a real Household, creator or not", () => {
    expect(canInvite({ isDemo: false }, { id: "m1" })).toBe(true);
    expect(canInvite({ isDemo: true }, { id: "m1" })).toBe(false);
    expect(canInvite({ isDemo: false }, null)).toBe(false);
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
