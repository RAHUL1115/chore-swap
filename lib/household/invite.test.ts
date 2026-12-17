import { describe, expect, it } from "vitest";
import { inviteView, isInviteToken, readInvitePreview } from "./invite";

const TOKEN = "0123456789abcdef".repeat(4);
const valid = {
  status: "valid",
  household_name: "Flat 4B",
  email: "sam@example.test",
  inviter_name: "Rahul",
} as const;

describe("isInviteToken", () => {
  it("accepts only 64 lowercase hex characters", () => {
    expect(isInviteToken(TOKEN)).toBe(true);
    expect(isInviteToken(TOKEN.toUpperCase())).toBe(false);
    expect(isInviteToken(TOKEN.slice(1))).toBe(false);
    expect(isInviteToken(`${TOKEN}0`)).toBe(false);
    expect(isInviteToken("not-a-token")).toBe(false);
  });
});

describe("readInvitePreview", () => {
  it("reads invite_preview's answer", () => {
    expect(readInvitePreview(valid)).toEqual({
      status: "valid",
      householdName: "Flat 4B",
      email: "sam@example.test",
      inviterName: "Rahul",
    });
  });

  it("treats anything it doesn't recognise as unknown", () => {
    expect(readInvitePreview({ status: "unknown" })).toEqual({ status: "unknown" });
    expect(readInvitePreview(null)).toEqual({ status: "unknown" });
    expect(readInvitePreview({ status: "weird", household_name: "x" })).toEqual({ status: "unknown" });
    expect(readInvitePreview({ status: "valid" })).toEqual({ status: "unknown" });
  });

  it("reads the Household a used Invite joined the signed-in person to, when invite_preview gives it", () => {
    expect(readInvitePreview({ ...valid, status: "used", household_id: "h2" })).toEqual({
      status: "used",
      householdName: "Flat 4B",
      email: "sam@example.test",
      inviterName: "Rahul",
      joinedHouseholdId: "h2",
    });
    expect(readInvitePreview({ ...valid, household_id: 7 })).not.toHaveProperty("joinedHouseholdId");
  });
});

describe("inviteView", () => {
  const preview = readInvitePreview(valid);

  it("asks a signed-out visitor to sign up or sign in with the Invite's email", () => {
    expect(inviteView(preview, null)).toEqual({
      kind: "join",
      signedIn: false,
      householdName: "Flat 4B",
      email: "sam@example.test",
      inviterName: "Rahul",
    });
  });

  it("offers to join when the signed-in Account's email matches, whatever its case", () => {
    expect(inviteView(preview, { email: "Sam@Example.TEST" })).toMatchObject({ kind: "join", signedIn: true });
  });

  it("says the Invite is for another email when the signed-in Account's differs", () => {
    expect(inviteView(preview, { email: "ana@example.test" })).toEqual({
      kind: "wrong-email",
      householdName: "Flat 4B",
      email: "sam@example.test",
      signedInAs: "ana@example.test",
    });
  });

  it("explains a cancelled or expired Invite, signed in or not", () => {
    for (const status of ["cancelled", "expired"] as const) {
      const closed = readInvitePreview({ ...valid, status });
      expect(inviteView(closed, null)).toEqual({ kind: "closed", reason: status, householdName: "Flat 4B" });
      expect(inviteView(closed, { email: "sam@example.test" })).toEqual({
        kind: "closed",
        reason: status,
        householdName: "Flat 4B",
      });
    }
  });

  it("offers to open the Household to the person who used the Invite", () => {
    const used = readInvitePreview({ ...valid, status: "used", household_id: "h2" });
    expect(inviteView(used, { email: "sam@example.test" })).toEqual({
      kind: "closed",
      reason: "used",
      householdName: "Flat 4B",
      open: { id: "h2", name: "Flat 4B" },
    });
  });

  it("offers nothing to open for a used Invite to anyone else, or to a signed-out visitor", () => {
    const used = readInvitePreview({ ...valid, status: "used" });
    const closed = { kind: "closed", reason: "used", householdName: "Flat 4B" };
    expect(inviteView(used, { email: "ana@example.test" })).toEqual(closed);
    expect(inviteView(used, null)).toEqual(closed);
    // A stale preview can't offer it to a signed-out visitor.
    expect(inviteView(readInvitePreview({ ...valid, status: "used", household_id: "h2" }), null)).toEqual(closed);
  });

  it("says an unknown link isn't valid", () => {
    expect(inviteView({ status: "unknown" }, null)).toEqual({ kind: "unknown" });
  });
});
