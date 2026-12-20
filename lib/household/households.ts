import { householdPath } from "@/lib/auth/routes";
import { INPUT_LIMITS } from "@/lib/rules/schemas";

/** A Household as the Households page reads it. */
export interface HouseholdListing {
  id: string;
  name: string;
  isDemo: boolean;
  /** Current Members: Former Members aren't counted. */
  memberCount: number;
  /** The signed-in person's own Invites not yet used, cancelled or expired (nobody sees anyone else's). */
  pendingInviteCount: number;
  /** Archived (paused) by vote or by its last departure. */
  archived?: boolean;
}

/** One card on the Households page. */
export interface HouseholdCard {
  id: string;
  href: string;
  name: string;
  membersLabel: string;
  isDemo: boolean;
  /** Archived: shown with an Archived badge. */
  archived: boolean;
  /** "2 pending Invites": the person's own, in a real Household; null when there are none. */
  pendingInvitesLabel: string | null;
}

export interface HouseholdsView {
  cards: HouseholdCard[];
  /** True when the person has no Demo household, so the page offers to create one. */
  offerDemo: boolean;
}

/**
 * Whether the person can create Invites: any Member of a real Household, equally
 * (a Demo household has none), while it isn't archived. `member` is the
 * signed-in person's Member, or null.
 */
export function canInvite(
  household: { isDemo: boolean; archivedAt?: string | null },
  member: { id: string } | null,
): boolean {
  return !household.isDemo && !household.archivedAt && member !== null;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the Households page shows for the Households the person can see: the Demo household first, then by name. */
export function householdsView(households: HouseholdListing[]): HouseholdsView {
  return {
    cards: [...households].sort(byDemoThenName).map((h) => ({
      id: h.id,
      href: householdPath(h.id),
      name: h.name,
      membersLabel: count(h.memberCount, "Member", "Members"),
      isDemo: h.isDemo,
      archived: h.archived ?? false,
      pendingInvitesLabel:
        !h.isDemo && h.pendingInviteCount > 0
          ? count(h.pendingInviteCount, "pending Invite", "pending Invites")
          : null,
    })),
    offerDemo: !households.some((h) => h.isDemo),
  };
}

function byDemoThenName(a: HouseholdListing, b: HouseholdListing): number {
  if (a.isDemo !== b.isDemo) return a.isDemo ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

/** Checks a new Household's name the way create_household does: trimmed, 1–60 characters. */
export function checkHouseholdName(input: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = input.trim();
  if (!name) return { ok: false, error: "Enter a name for the Household." };
  if ([...name].length > INPUT_LIMITS.householdNameMax) {
    return { ok: false, error: `Keep the name to ${INPUT_LIMITS.householdNameMax} characters or fewer.` };
  }
  return { ok: true, name };
}
