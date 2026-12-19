"use client";

import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import { SwapCircle, TotalsPreview } from "@/components/swaps/totals-preview";
import { points, shortDate } from "@/lib/board";
import type { SwapRequestView, SwapTotals } from "@/lib/requests";

interface Person {
  displayName: string;
  colour: string;
}

/** "Swapped": who now has which Chore, and both Weekly totals before and after. */
export function SwapAccepted({
  request,
  totals,
  recipient,
  sender,
  boardHref,
  onClose,
}: {
  request: SwapRequestView;
  totals: SwapTotals;
  /** The acting Member, who accepted. */
  recipient: Person;
  sender: Person;
  boardHref: string;
  onClose: () => void;
}) {
  // A Cover request moves just one Chore, to the recipient.
  const rows = [
    { chore: request.offered, owner: recipient, label: "Now yours" },
    ...(request.requested ? [{ chore: request.requested, owner: sender, label: `Now ${sender.displayName}'s` }] : []),
  ];
  const swapped = rows.length === 2;
  return (
    <Panel
      open
      title={swapped ? "Swapped" : "Covered"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose}>
            Back to requests
          </button>
          <Link href={boardHref} className={button.primary} data-autofocus>
            See the board
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="relative flex flex-col gap-2">
          {rows.map(({ chore, owner, label }, i) => (
            <div key={chore.name + i} className="flex min-h-21 items-center gap-3 rounded-md bg-primary-tint px-4 py-3 pr-16">
              <span className={!swapped ? "" : i === 0 ? "animate-swap-down" : "animate-swap-up"}>
                <Avatar name={owner.displayName} colour={owner.colour} size={48} />
              </span>
              <span className="min-w-0">
                <span className="block text-md font-bold">{chore.name}</span>
                <span className="block text-sm text-muted">
                  {label} · {shortDate(chore.dueDate)} · {points(chore.effort)}
                </span>
              </span>
            </div>
          ))}
          {swapped && <SwapCircle className="absolute top-1/2 right-4 -translate-y-1/2 rotate-90 animate-spin-in" />}
        </div>
        <section className="flex flex-col gap-3">
          <h3 className="text-lg font-bold">Effort that week</h3>
          <TotalsPreview
            ringed
            rows={[
              { name: `${recipient.displayName} (you)`, colour: recipient.colour, ...totals.recipient },
              { name: sender.displayName, colour: sender.colour, ...totals.sender },
            ]}
          />
        </section>
      </div>
    </Panel>
  );
}
