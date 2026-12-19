/** The link the Invite's creator copies and sends: the Invite page for this token, on this site. */
export function inviteLink(origin: string, token: string): string {
  return `${origin}/invite/${token}`;
}

/** The columns of an Invite the Invites list reads. Name them: `select *` fails, as nobody may read token_hash. */
export const INVITE_LIST_COLUMNS = "id, email, created_at, expires_at, used_at, cancelled_at";

export interface InviteRow {
  id: string;
  email: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  cancelled_at: string | null;
}

/** One pending Invite in its creator's list. */
export interface PendingInvite {
  id: string;
  email: string;
  expiresAt: string;
}

/** The Invites still waiting to be used (not used, cancelled or expired), newest first. */
export function pendingInvites(rows: readonly InviteRow[], now: Date): PendingInvite[] {
  return rows
    .filter((r) => !r.used_at && !r.cancelled_at && Date.parse(r.expires_at) > now.getTime())
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .map((r) => ({ id: r.id, email: r.email, expiresAt: r.expires_at }));
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** How long an Invite has left: "Expires in 7 days", "Expires in 5 hours", "Expires in under an hour" or "Expired". */
export function expiresLabel(expiresAt: string, now: Date): string {
  const left = Date.parse(expiresAt) - now.getTime();
  if (left <= 0) return "Expired";
  if (left >= DAY) return `Expires in ${plural(Math.ceil(left / DAY), "day")}`;
  if (left >= HOUR) return `Expires in ${plural(Math.ceil(left / HOUR), "hour")}`;
  return "Expires in under an hour";
}
