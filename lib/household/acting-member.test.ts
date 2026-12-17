import { describe, expect, it } from "vitest";
import { pickActingMember, type HouseholdMember } from "./acting-member";

const maya: HouseholdMember = { id: "m-maya", displayName: "Maya", colour: "m1", accountId: null };
const dev: HouseholdMember = { id: "m-dev", displayName: "Dev", colour: "m2", accountId: null };
const priya: HouseholdMember = { id: "m-priya", displayName: "Priya", colour: "m3", accountId: null };
const sam: HouseholdMember = { id: "m-sam", displayName: "Sam", colour: "m4", accountId: null };
const demoMembers = [dev, priya, maya, sam];

describe("pickActingMember in a Demo household", () => {
  it("views as Maya when this tab hasn't chosen anyone", () => {
    expect(pickActingMember({ isDemo: true, members: demoMembers, accountId: "acc-1", chosenId: null })).toBe(maya);
  });

  it("views as the Demo member this tab chose", () => {
    expect(pickActingMember({ isDemo: true, members: demoMembers, accountId: "acc-1", chosenId: "m-dev" })).toBe(dev);
  });

  it("falls back to Maya when the chosen id isn't a Member of this Household", () => {
    expect(
      pickActingMember({ isDemo: true, members: demoMembers, accountId: "acc-1", chosenId: "m-from-elsewhere" }),
    ).toBe(maya);
  });
});

describe("pickActingMember in a real Household", () => {
  const me: HouseholdMember = { id: "m-me", displayName: "Rahul", colour: "m1", accountId: "acc-me" };
  const flatmate: HouseholdMember = { id: "m-flat", displayName: "Maya", colour: "m2", accountId: "acc-flat" };

  it("always acts as the person's own Member, whatever the tab chose", () => {
    expect(
      pickActingMember({ isDemo: false, members: [flatmate, me], accountId: "acc-me", chosenId: "m-flat" }),
    ).toBe(me);
  });

  it("acts as nobody when the person isn't a Member", () => {
    expect(pickActingMember({ isDemo: false, members: [flatmate], accountId: "acc-me", chosenId: null })).toBeNull();
  });
});
