import { describe, expect, it } from "vitest";
import { invitePath, inviteView, isInviteToken, readInvitePreview } from "./invite";

const TOKEN = "0123456789abcdef".repeat(4);
const valid = {
  status: "valid",
  household_name: "Flat 4B",
  email: "sam@example.test",
  inviter_name: "Rahul",
} as const;

describe("isInviteToken and invitePath", () => {
  it("accepts only 64 lowercase hex characters", () => {
    expect(isInviteToken(TOKEN)).toBe(true);
    expect(isInviteToken(TOKEN.toUpperCase())).toBe(false);
    expect(isInviteToken(TOKEN.slice(1))).toBe(false);
    expect(isInviteToken(`${TOKEN}0`)).toBe(false);
    expect(isInviteToken("not-a-token")).toBe(false);
  });

  it("puts the token under /invite", () => {
    expect(invitePath(TOKEN)).toBe(`/invite/${TOKEN}`);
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
});

describe("inviteView", () => {
  const preview = readInvitePreview(valid);

  it("asks a signed-out visitor to sign up or sign in with the Invite's email", () => {
    expect(inviteView(preview, null, [])).toEqual({
      kind: "join",
      signedIn: false,
      householdName: "Flat 4B",
      email: "sam@example.test",
      inviterName: "Rahul",
    });
  });

  it("offers to join when the signed-in Account's email matches, whatever its case", () => {
    expect(inviteView(preview, { email: "Sam@Example.TEST" }, [])).toMatchObject({ kind: "join", signedIn: true });
  });

  it("says the Invite is for another email when the signed-in Account's differs", () => {
    expect(inviteView(preview, { email: "ana@example.test" }, [])).toEqual({
      kind: "wrong-email",
      householdName: "Flat 4B",
      email: "sam@example.test",
      signedInAs: "ana@example.test",
    });
  });

  it("explains a cancelled or expired Invite, signed in or not", () => {
    for (const status of ["cancelled", "expired"] as const) {
      const closed = readInvitePreview({ ...valid, status });
      expect(inviteView(closed, null, [])).toEqual({ kind: "closed", reason: status, householdName: "Flat 4B" });
      expect(inviteView(closed, { email: "sam@example.test" }, [])).toEqual({
        kind: "closed",
        reason: status,
        householdName: "Flat 4B",
      });
    }
  });

  it("offers to open the Household when a used Invite's Household is one the person belongs to", () => {
    const used = readInvitePreview({ ...valid, status: "used" });
    const mine = [
      { id: "h1", name: "Other place" },
      { id: "h2", name: "Flat 4B" },
    ];
    expect(inviteView(used, { email: "sam@example.test" }, mine)).toEqual({
      kind: "closed",
      reason: "used",
      householdName: "Flat 4B",
      open: { id: "h2", name: "Flat 4B" },
    });
  });

  it("offers nothing to open when the used Invite's Household isn't (clearly) one of theirs", () => {
    const used = readInvitePreview({ ...valid, status: "used" });
    expect(inviteView(used, null, [])).toEqual({ kind: "closed", reason: "used", householdName: "Flat 4B" });
    expect(inviteView(used, { email: "sam@example.test" }, [{ id: "h1", name: "Elsewhere" }])).not.toHaveProperty(
      "open",
    );
    const twoNamedAlike = [
      { id: "h1", name: "Flat 4B" },
      { id: "h2", name: "Flat 4B" },
    ];
    expect(inviteView(used, { email: "sam@example.test" }, twoNamedAlike)).not.toHaveProperty("open");
  });

  it("says an unknown link isn't valid", () => {
    expect(inviteView({ status: "unknown" }, null, [])).toEqual({ kind: "unknown" });
  });
});
