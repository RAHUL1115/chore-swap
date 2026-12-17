import { householdPath } from "@/lib/auth/routes";
import { INPUT_LIMITS } from "@/lib/rules/schemas";

/** A Household as the Households page reads it. */
export interface HouseholdListing {
  id: string;
  name: string;
  isDemo: boolean;
  memberCount: number;
  /** The signed-in person is this Household's Admin. */
  isAdmin: boolean;
  /** Invites not yet used, cancelled or expired. Only the Admin can see any. */
  pendingInviteCount: number;
}

/** One card on the Households page. */
export interface HouseholdCard {
  id: string;
  href: string;
  name: string;
  membersLabel: string;
  isDemo: boolean;
  /** Shows the Admin mark: only ever on a real Household. */
  isAdmin: boolean;
  /** "2 pending Invites", for the Admin only; null when there are none. */
  pendingInvitesLabel: string | null;
}

export interface HouseholdsView {
  cards: HouseholdCard[];
  /** True when the person has no Demo household, so the page offers to create one. */
  offerDemo: boolean;
}

/**
 * The Admin of a real Household: the only person who sees any Invites (a Demo
 * household has none). `member` is the signed-in person's Member, or null.
 */
export function adminsRealHousehold(household: { isDemo: boolean }, member: { isAdmin: boolean } | null): boolean {
  return !household.isDemo && Boolean(member?.isAdmin);
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the Households page shows for the Households the person can see: the Demo household first, then by name. */
export function householdsView(households: HouseholdListing[]): HouseholdsView {
  return {
    cards: [...households].sort(byDemoThenName).map((h) => {
      const isAdmin = adminsRealHousehold(h, h);
      return {
        id: h.id,
        href: householdPath(h.id),
        name: h.name,
        membersLabel: count(h.memberCount, "Member", "Members"),
        isDemo: h.isDemo,
        isAdmin,
        pendingInvitesLabel:
          isAdmin && h.pendingInviteCount > 0
            ? count(h.pendingInviteCount, "pending Invite", "pending Invites")
            : null,
      };
    }),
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
