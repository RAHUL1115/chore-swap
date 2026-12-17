/** An Invite's token: 32 random bytes as 64 lowercase hex characters (create_invite). */
const TOKEN = /^[0-9a-f]{64}$/;

export function isInviteToken(value: string): boolean {
  return TOKEN.test(value);
}

/** Where an Invite link opens. */
export function invitePath(token: string): string {
  return `/invite/${token}`;
}

/** What invite_preview says about a token (docs/specs/01-database-design.md, "Spec 2 decisions"). */
export type InvitePreview =
  | { status: "unknown" }
  | {
      status: "valid" | "used" | "cancelled" | "expired";
      householdName: string;
      email: string;
      inviterName: string;
    };

const KNOWN = new Set(["valid", "used", "cancelled", "expired"]);

/** Reads invite_preview's jsonb. Anything unexpected counts as an unknown Invite. */
export function readInvitePreview(data: unknown): InvitePreview {
  const d = (data ?? {}) as Record<string, unknown>;
  const { status, household_name, email, inviter_name } = d;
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
      /** For a used Invite: the person's own Household it was for, when that's clear. */
      open?: { id: string; name: string };
    };

/**
 * Decides the Invite page from the preview, who is signed in (null when
 * nobody is) and the real Households that person belongs to. invite_preview
 * gives no Household id, so a used Invite is matched to the person's
 * Households by name, and only when exactly one has it.
 */
export function inviteView(
  preview: InvitePreview,
  viewer: { email: string } | null,
  myHouseholds: { id: string; name: string }[],
): InviteView {
  if (preview.status === "unknown") return { kind: "unknown" };
  const { householdName, email, inviterName } = preview;

  if (preview.status === "valid") {
    if (viewer && viewer.email.trim().toLowerCase() !== email) {
      return { kind: "wrong-email", householdName, email, signedInAs: viewer.email };
    }
    return { kind: "join", signedIn: viewer !== null, householdName, email, inviterName };
  }

  const closed: InviteView = { kind: "closed", reason: preview.status, householdName };
  if (preview.status === "used" && viewer) {
    const matches = myHouseholds.filter((h) => h.name === householdName);
    if (matches.length === 1) return { ...closed, open: matches[0] };
  }
  return closed;
}
