import { byErrorCode, NOT_ALLOWED, SAVE_FAILED } from "@/lib/errors/codes";

/** The fixed codes create_household, create_invite and cancel_invite raise (docs/specs/01-database-design.md, "Spec 2 decisions"). */
const HOUSEHOLD_ERRORS: Record<string, string> = {
  invalid_name: "Give the Household a name of up to 60 characters.",
  invalid_email: "Enter a valid email address.",
  already_member: "This email already belongs to a Member of this Household.",
  not_admin: "Only the Household's Admin can create or cancel Invites.",
  invite_not_found: "This Invite no longer exists.",
  name_required: "Your Account needs a display name first.",
  not_allowed: NOT_ALLOWED,
};

/** A readable reason a Household or Invite action failed, from the database's error (or a network failure). */
export const householdActionError = byErrorCode(HOUSEHOLD_ERRORS, SAVE_FAILED);

/** What to do about an Invite that can't be used. */
export const ASK_FOR_NEW_INVITE = "Ask the Household's Admin for a new Invite.";

/** The fixed codes accept_invite raises. */
const ACCEPT_ERRORS: Record<string, string> = {
  invite_not_found: `This Invite link isn't valid. ${ASK_FOR_NEW_INVITE}`,
  invite_used: `This Invite has already been used. ${ASK_FOR_NEW_INVITE}`,
  invite_cancelled: `This Invite was cancelled. ${ASK_FOR_NEW_INVITE}`,
  invite_expired: `This Invite has expired. ${ASK_FOR_NEW_INVITE}`,
  name_required: "Your Account needs a display name before you can join.",
  wrong_email: "This Invite is for a different email. Sign in with the email it was sent to, or ask for a new Invite.",
  not_allowed: "Sign in to accept this Invite.",
};

/** A readable reason accepting an Invite failed. */
export const acceptInviteError = byErrorCode(ACCEPT_ERRORS, SAVE_FAILED);
