import type { MemberNames, SwapRequestView, SwapSnapshot } from "./types";

export interface StatusPill {
  label: string;
  tone: "info" | "warn" | "success" | "neutral";
  icon: "inbox" | "clock" | "done" | "minus" | "x";
}

export interface TradeSide {
  label: string;
  chore: SwapSnapshot;
}

export interface RequestCard {
  /** "Maya asked you to swap". */
  title: string;
  pill: StatusPill;
  /** The lead's side: what they give (the recipient leads on their own card). */
  left: TradeSide;
  right: TradeSide;
  /** Heading over the before/after totals. */
  previewTitle: string;
  /** Past requests only: what the outcome means for the board. */
  outcome: string | null;
}

const nameOf = (names: MemberNames, id: string) => names[id] ?? "Someone";

/**
 * How a request reads for the acting Member `me`: the recipient sees their own
 * side on the left; the sender and third parties see the sender's side.
 */
export function describeRequest(r: SwapRequestView, me: string | null, names: MemberNames): RequestCard {
  const iSent = r.senderId === me;
  const iAnswer = r.recipientId === me;
  const sender = iSent ? "You" : nameOf(names, r.senderId);
  const recipient = iAnswer ? "you" : nameOf(names, r.recipientId);

  const leadId = iAnswer ? r.recipientId : r.senderId;
  const otherId = iAnswer ? r.senderId : r.recipientId;
  const leadGives = iAnswer ? r.requested : r.offered;
  const leadGets = iAnswer ? r.offered : r.requested;
  const lead = leadId === me ? "You" : nameOf(names, leadId);
  const other = otherId === me ? "You" : nameOf(names, otherId);

  let giveLabel: string;
  let getLabel: string;
  if (r.status === "pending") {
    giveLabel = lead === "You" ? "You give" : `${lead} gives`;
    getLabel = lead === "You" ? "You receive" : `${lead} receives`;
  } else if (r.status === "accepted") {
    giveLabel = `${lead} gave`;
    getLabel = `${lead} received`;
  } else {
    giveLabel = `${lead} would have given`;
    getLabel = `${lead} would have received`;
  }

  const pill: StatusPill =
    r.status === "pending"
      ? iAnswer
        ? { label: "Needs your reply", tone: "info", icon: "inbox" }
        : { label: `Waiting for ${nameOf(names, r.recipientId)}`, tone: "warn", icon: "clock" }
      : r.status === "accepted"
        ? { label: "Accepted", tone: "success", icon: "done" }
        : r.status === "declined"
          ? { label: "Declined", tone: "neutral", icon: "minus" }
          : { label: "Cancelled", tone: "neutral", icon: "x" };

  const has = (who: string) => (who === "You" ? "You now have" : `${who} now has`);
  const outcome =
    r.status === "pending"
      ? null
      : r.status === "accepted"
        ? `${has(lead)} ${leadGets.name}. ${has(other)} ${leadGives.name}.`
        : "Nothing changed. Everyone kept their own chores.";

  return {
    title: `${sender} asked ${recipient} to swap`,
    pill,
    left: { label: giveLabel, chore: leadGives },
    right: { label: getLabel, chore: leadGets },
    previewTitle:
      r.status === "accepted"
        ? "Effort before and after"
        : iAnswer
          ? "If you accept"
          : `If ${nameOf(names, r.recipientId)} accepts`,
    outcome,
  };
}
