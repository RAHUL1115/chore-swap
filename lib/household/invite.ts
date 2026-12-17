/** An Invite's token: 32 random bytes as 64 lowercase hex characters (create_invite). */
const TOKEN = /^[0-9a-f]{64}$/;

export function isInviteToken(value: string): boolean {
  return TOKEN.test(value);
}

/** What invite_preview says about a token (docs/specs/01-database-design.md, "Spec 2 decisions"). */
export type InvitePreview =
  | { status: "unknown" }
  | {
      status: "valid" | "used" | "cancelled" | "expired";
      householdName: string;
      email: string;
      inviterName: string;
      /**
       * Only for a used Invite, and only when the signed-in person is the one
       * who used it and is still a Member: the Household it joined them to.
       */
      joinedHouseholdId?: string;
    };

const KNOWN = new Set(["valid", "used", "cancelled", "expired"]);

/** Reads invite_preview's jsonb. Anything unexpected counts as an unknown Invite. */
export function readInvitePreview(data: unknown): InvitePreview {
  const d = (data ?? {}) as Record<string, unknown>;
  const { status, household_name, email, inviter_name, household_id } = d;
  if (
    typeof status !== "string" ||
    !KNOWN.has(status) ||
    typeof household_name !== "string" ||
    typeof email !== "string" ||
    typeof inviter_name !== "string"
  ) {
    return { status: "unknown" };
  }
  return {
    status: status as "valid" | "used" | "cancelled" | "expired",
    householdName: household_name,
    email,
    inviterName: inviter_name,
    ...(typeof household_id === "string" && { joinedHouseholdId: household_id }),
  };
}

/** What the Invite page shows. */
export type InviteView =
  | { kind: "unknown" }
  | { kind: "join"; signedIn: boolean; householdName: string; email: string; inviterName: string }
  | { kind: "wrong-email"; householdName: string; email: string; signedInAs: string }
  | {
      kind: "closed";
      reason: "used" | "cancelled" | "expired";
      householdName: string;
      /** For an Invite the signed-in person used: the Household it joined them to. */
      open?: { id: string; name: string };
    };

/** Decides the Invite page from the preview and who is signed in (null when nobody is). */
export function inviteView(preview: InvitePreview, viewer: { email: string } | null): InviteView {
  if (preview.status === "unknown") return { kind: "unknown" };
  const { householdName, email, inviterName } = preview;

  if (preview.status === "valid") {
    if (viewer && viewer.email.trim().toLowerCase() !== email) {
      return { kind: "wrong-email", householdName, email, signedInAs: viewer.email };
    }
    return { kind: "join", signedIn: viewer !== null, householdName, email, inviterName };
  }

  const closed: InviteView = { kind: "closed", reason: preview.status, householdName };
  if (preview.status === "used" && viewer && preview.joinedHouseholdId) {
    return { ...closed, open: { id: preview.joinedHouseholdId, name: householdName } };
  }
  return closed;
}
