/** A Member as the screens need it. `colour` is a palette key (m1–m8) for the `--color-mN-*` tokens. */
export interface HouseholdMember {
  id: string;
  displayName: string;
  colour: string;
  accountId: string | null;
  /** A Demo member's fixed place in the sample data; null for real Members. */
  demoSlot: DemoSlot | null;
  /** Left or was removed: still named in history, never offered as an Assignee or recipient. */
  former?: boolean;
}

export type DemoSlot = "you" | "dev" | "priya" | "sam";

/** The Demo member a tab views as until it chooses someone else: the one named after the owner. */
export const DEFAULT_DEMO_SLOT: DemoSlot = "you";

/**
 * Who the person is acting as. In a Demo household it's the Demo member this
 * tab chose, or the "you" Demo member by default. Anywhere else it's always the person's own
 * Member (or nobody), whatever the tab chose: switching exists only in a Demo
 * household. The database re-checks this on every write (`can_act_as`).
 */
export function pickActingMember(input: {
  isDemo: boolean;
  members: readonly HouseholdMember[];
  accountId: string;
  chosenId: string | null;
}): HouseholdMember | null {
  const { isDemo, members, accountId, chosenId } = input;
  if (!isDemo) return members.find((m) => m.accountId === accountId) ?? null;
  return (
    members.find((m) => m.id === chosenId) ??
    members.find((m) => m.demoSlot === DEFAULT_DEMO_SLOT) ??
    null
  );
}
