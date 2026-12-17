import { describe, expect, it } from "vitest";
import { pickActingMember, type HouseholdMember } from "./acting-member";

// The "you" Demo member carries the owner's name, which can be anything, even "Dev".
const you: HouseholdMember = { id: "m-you", displayName: "Dev", colour: "m1", accountId: null, demoSlot: "you", isAdmin: false };
const dev: HouseholdMember = { id: "m-dev", displayName: "Dev", colour: "m2", accountId: null, demoSlot: "dev", isAdmin: false };
const priya: HouseholdMember = { id: "m-priya", displayName: "Priya", colour: "m3", accountId: null, demoSlot: "priya", isAdmin: false };
const sam: HouseholdMember = { id: "m-sam", displayName: "Sam", colour: "m4", accountId: null, demoSlot: "sam", isAdmin: false };
const demoMembers = [dev, priya, you, sam];

describe("pickActingMember in a Demo household", () => {
  it("views as the \"you\" Demo member when this tab hasn't chosen anyone", () => {
    expect(pickActingMember({ isDemo: true, members: demoMembers, accountId: "acc-1", chosenId: null })).toBe(you);
  });

  it("views as the Demo member this tab chose", () => {
    expect(pickActingMember({ isDemo: true, members: demoMembers, accountId: "acc-1", chosenId: "m-dev" })).toBe(dev);
  });

  it("falls back to the \"you\" Demo member when the chosen id isn't a Member of this Household", () => {
    expect(
      pickActingMember({ isDemo: true, members: demoMembers, accountId: "acc-1", chosenId: "m-from-elsewhere" }),
    ).toBe(you);
  });
});

describe("pickActingMember in a real Household", () => {
  const me: HouseholdMember = { id: "m-me", displayName: "Rahul", colour: "m1", accountId: "acc-me", demoSlot: null, isAdmin: true };
  const flatmate: HouseholdMember = { id: "m-flat", displayName: "Maya", colour: "m2", accountId: "acc-flat", demoSlot: null, isAdmin: false };

  it("always acts as the person's own Member, whatever the tab chose", () => {
    expect(
      pickActingMember({ isDemo: false, members: [flatmate, me], accountId: "acc-me", chosenId: "m-flat" }),
    ).toBe(me);
  });

  it("acts as nobody when the person isn't a Member", () => {
    expect(pickActingMember({ isDemo: false, members: [flatmate], accountId: "acc-me", chosenId: null })).toBeNull();
  });
});
