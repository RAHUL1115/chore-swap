/** A Member as the screens need it. `colour` is a palette key (m1–m4) for the `--color-mN-*` tokens. */
export interface HouseholdMember {
  id: string;
  displayName: string;
  colour: string;
  accountId: string | null;
}

/** The Demo member a tab views as until it chooses someone else. */
export const DEFAULT_DEMO_MEMBER = "Maya";

/**
 * Who the person is acting as. In a Demo household it's the Demo member this
 * tab chose, or Maya by default. Anywhere else it's always the person's own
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
    members.find((m) => m.displayName === DEFAULT_DEMO_MEMBER) ??
    null
  );
}
