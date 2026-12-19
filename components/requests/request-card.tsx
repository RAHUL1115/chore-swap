"use client";

import { Avatar } from "@/components/ui/avatar";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";
import { ChoreTile, SwapCircle, TotalsPreview, type TotalsRow } from "@/components/swaps/totals-preview";
import type { HouseholdMember } from "@/components/household/acting-member";
import {
  cancelReasonText,
  changedRows,
  describeRequest,
  type ChangedRow,
  type MemberNames,
  type StatusPill,
  type SwapRequestView,
} from "@/lib/requests";
import { coverPreview, swapPreview, type RuleChore } from "@/lib/rules";
import { TOUR_HOOK, type TourHook } from "@/lib/tour";
import type { CardAction } from "./requests-screen";
import { formatWhen } from "./format-time";

const PILL_TONE: Record<StatusPill["tone"], string> = {
  info: "bg-info-tint text-info",
  warn: "bg-warn-tint text-warn",
  success: "bg-primary-tint text-primary",
  neutral: "bg-subtle text-muted",
};

/**
 * One Swap or Cover request: who asked whom, its Chore(s), the note, totals,
 * outcome and the actions this Member may take.
 */
export function RequestCard({
  request: r,
  me,
  names,
  members,
  chores,
  highlighted,
  busy,
  refusal,
  tourHook,
  onAction,
}: {
  request: SwapRequestView;
  /** Demo household: the guided tour's hook on this card. */
  tourHook?: TourHook | null;
  me: string | null;
  names: MemberNames;
  members: readonly HouseholdMember[];
  /** Current Chores in pending requests' weeks. */
  chores: readonly RuleChore[];
  highlighted: boolean;
  busy: CardAction | null;
  refusal: { message: string; rows: ChangedRow[] } | null;
  onAction: (action: CardAction, from: HTMLElement | null) => void;
}) {
  const card = describeRequest(r, me, names);
  const sender = members.find((m) => m.id === r.senderId);
  const recipient = members.find((m) => m.id === r.recipientId);
  const pending = r.status === "pending";
  const reason = cancelReasonText(r, me, names);
  const rows = changedRows(r, names);
  const titleId = `request-${r.id}-title`;

  const label = (m: HouseholdMember | undefined) => (m ? `${m.displayName}${m.id === me ? " (you)" : ""}` : "Someone");
  let totals: TotalsRow[] | null = null;
  if (sender && recipient) {
    if (r.status === "accepted" && r.totals) {
      totals = [
        { name: label(sender), colour: sender.colour, ...r.totals.sender },
        { name: label(recipient), colour: recipient.colour, ...r.totals.recipient },
      ];
    } else if (pending) {
      const offered = chores.find((c) => c.id === r.offeredChoreId);
      const requested = r.requestedChoreId ? chores.find((c) => c.id === r.requestedChoreId) : undefined;
      const p =
        r.kind === "cover"
          ? offered?.assigneeId
            ? coverPreview(chores, offered, r.recipientId)
            : null
          : offered?.assigneeId && requested?.assigneeId
            ? swapPreview(chores, offered, requested)
            : null;
      if (p) {
        totals = [
          { name: label(sender), colour: sender.colour, ...p.sender },
          { name: label(recipient), colour: recipient.colour, ...p.recipient },
        ];
      }
    }
    if (totals && r.recipientId === me) totals.reverse();
  }

  const busyBlock = Boolean(busy);
  return (
    <article
      id={`request-${r.id}`}
      tabIndex={-1}
      aria-labelledby={titleId}
      data-tour={tourHook ?? undefined}
      className={`flex scroll-mt-24 flex-col gap-4 rounded-lg bg-surface p-5 shadow-card ${
        highlighted ? "inset-shadow-ring-selected" : ""
      }`}
    >
      <div className="flex flex-wrap items-start gap-3">
        {sender && <Avatar name={sender.displayName} colour={sender.colour} size={40} />}
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-md font-bold">
            {card.title}
          </h3>
          <p className="text-sm text-muted tabular-nums">{formatWhen(r.resolvedAt ?? r.createdAt)}</p>
        </div>
        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 text-pill font-semibold ${PILL_TONE[card.pill.tone]}`}>
          <Icon name={card.pill.icon} small />
          {card.pill.label}
        </span>
      </div>

      {reason && (
        <div role="group" aria-label="What changed" className="rounded-md bg-danger-tint p-4 text-danger">
          <p className="flex items-start gap-2 font-semibold">
            <Icon name="alert" className="mt-px" />
            {reason}
          </p>
          {rows.length > 0 && <ChangedTable rows={rows} />}
        </div>
      )}

      {card.right ? (
        <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center" data-tour={TOUR_HOOK.requestTerms}>
          <ChoreTile label={card.left.label} chore={card.left.chore} />
          <SwapCircle className="max-sm:rotate-90" />
          <ChoreTile label={card.right.label} chore={card.right.chore} />
        </div>
      ) : (
        <div className="flex">
          <ChoreTile label={card.left.label} chore={card.left.chore} sub="Nothing in return" />
        </div>
      )}

      {r.note && (
        <p className="text-sm">
          <span className="font-semibold">{r.senderId === me ? "Your note:" : `${names[r.senderId] ?? "Their"}'s note:`}</span>{" "}
          “{r.note}”
        </p>
      )}

      {card.outcome && <p className="font-semibold">{card.outcome}</p>}

      {totals && (
        <section aria-label={card.previewTitle} data-tour={TOUR_HOOK.requestPreview} className="flex flex-col gap-3">
          <h4 className="font-bold">{card.previewTitle}</h4>
          <TotalsPreview rows={totals} ringed />
        </section>
      )}

      {refusal && (
        <div role="alert" className="rounded-md bg-danger-tint p-4 text-danger">
          <p className="flex items-start gap-2 font-semibold">
            <Icon name="alert" className="mt-px" />
            {refusal.message}
          </p>
          {refusal.rows.length > 0 && <ChangedTable rows={refusal.rows} />}
        </div>
      )}

      {pending && r.recipientId === me && (
        <div className="flex flex-wrap gap-3" data-tour={TOUR_HOOK.requestActions}>
          <button
            type="button"
            className={`${button.primary} max-w-70 flex-1`}
            aria-disabled={busyBlock || undefined}
            onClick={(e) => !busyBlock && onAction("accept", e.currentTarget)}
          >
            {busy === "accept" ? "Accepting…" : r.kind === "cover" ? "Accept cover" : "Accept swap"}
          </button>
          <button
            type="button"
            className={`${button.secondary} max-w-40 flex-1`}
            aria-disabled={busyBlock || undefined}
            onClick={(e) => !busyBlock && onAction("decline", e.currentTarget)}
          >
            {busy === "decline" ? "Declining…" : "Decline"}
          </button>
        </div>
      )}
      {pending && r.senderId === me && (
        <div>
          <button
            type="button"
            className={button.secondary}
            aria-disabled={busyBlock || undefined}
            onClick={(e) => !busyBlock && onAction("cancel", e.currentTarget)}
          >
            {busy === "cancel" ? "Cancelling…" : "Cancel request"}
          </button>
        </div>
      )}
    </article>
  );
}

function ChangedTable({ rows }: { rows: ChangedRow[] }) {
  return (
    <table className="mt-3 w-full text-left text-sm text-ink">
      <thead className="text-muted">
        <tr>
          <th scope="col" className="py-1 pr-3 font-semibold">Detail</th>
          <th scope="col" className="py-1 pr-3 font-semibold">When requested</th>
          <th scope="col" className="py-1 font-semibold">Now</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.detail} className="border-t border-danger-line">
            <th scope="row" className="py-1.5 pr-3 font-medium">{row.detail}</th>
            <td className="py-1.5 pr-3">{row.whenRequested}</td>
            <td className="py-1.5 font-bold">{row.now}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
