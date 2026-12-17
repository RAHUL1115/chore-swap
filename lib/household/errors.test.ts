import { describe, expect, it } from "vitest";
import { SAVE_FAILED } from "@/lib/errors/codes";
import { acceptInviteError, householdActionError } from "./errors";

describe("householdActionError", () => {
  it("explains the codes create_household, create_invite and cancel_invite raise", () => {
    expect(householdActionError({ message: "already_member" })).toBe("This email already belongs to a Member of this Household.");
    expect(householdActionError({ message: "not_admin" })).toBe("Only the Household's Admin can create or cancel Invites.");
    expect(householdActionError({ message: "invalid_email" })).toBe("Enter a valid email address.");
  });

  it("falls back for anything else", () => {
    expect(householdActionError({ message: "Failed to fetch" })).toBe(SAVE_FAILED);
  });
});

describe("acceptInviteError", () => {
  it("tells the invited person what went wrong and to ask for a new Invite", () => {
    expect(acceptInviteError({ message: "invite_used" })).toBe(
      "This Invite has already been used. Ask the Household's Admin for a new Invite.",
    );
    expect(acceptInviteError({ message: "wrong_email" })).toBe(
      "This Invite is for a different email. Sign in with the email it was sent to, or ask for a new Invite.",
    );
  });
});
