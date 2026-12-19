/** A Former Member's limited view of a Household they left (ADR 0002): only what's still open. */
export interface FormerHousehold {
  id: string;
  name: string;
  currency: string;
  archived: boolean;
  member: { id: string; displayName: string; colour: string };
  /** Members they still have open items with (repayments, Disputes, a balance). */
  counterparties: { id: string; displayName: string; colour: string; former: boolean }[];
}

interface MemberJson {
  id: string;
  display_name: string;
  colour: string;
  former?: boolean;
}

/** Reads `former_household`'s result. */
export function readFormerHousehold(json: unknown): FormerHousehold {
  const h = json as {
    id: string;
    name: string;
    currency: string;
    archived: boolean;
    member: MemberJson;
    counterparties: MemberJson[];
  };
  return {
    id: h.id,
    name: h.name,
    currency: h.currency,
    archived: h.archived,
    member: { id: h.member.id, displayName: h.member.display_name, colour: h.member.colour },
    counterparties: h.counterparties.map((c) => ({
      id: c.id,
      displayName: c.display_name,
      colour: c.colour,
      former: c.former ?? false,
    })),
  };
}
