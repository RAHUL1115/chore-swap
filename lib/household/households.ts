import { householdPath } from "@/lib/auth/routes";

/** A Household as the Households page reads it. */
export interface HouseholdSummary {
  id: string;
  name: string;
  isDemo: boolean;
  memberCount: number;
}

/** One card on the Households page. */
export interface HouseholdCard {
  id: string;
  href: string;
  name: string;
  membersLabel: string;
  isDemo: boolean;
}

export interface HouseholdsView {
  cards: HouseholdCard[];
  /** True when the person has no Demo household, so the page offers to create one. */
  offerDemo: boolean;
}

/** What the Households page shows for the Households the person can see: the Demo household first, then by name. */
export function householdsView(households: HouseholdSummary[]): HouseholdsView {
  return {
    cards: [...households].sort(byDemoThenName).map((h) => ({
      id: h.id,
      href: householdPath(h.id),
      name: h.name,
      membersLabel: `${h.memberCount} ${h.memberCount === 1 ? "Member" : "Members"}`,
      isDemo: h.isDemo,
    })),
    offerDemo: !households.some((h) => h.isDemo),
  };
}

function byDemoThenName(a: HouseholdSummary, b: HouseholdSummary): number {
  if (a.isDemo !== b.isDemo) return a.isDemo ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}
