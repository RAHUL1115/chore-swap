import Link from "next/link";
import type { HouseholdCard } from "@/lib/household/households";
import { Icon } from "@/components/ui/icons";

/** The Households page list: each card opens that Household's board. */
export function HouseholdCards({ cards }: { cards: HouseholdCard[] }) {
  if (cards.length === 0) return null;
  return (
    <ul className="flex flex-col gap-4">
      {cards.map((card) => (
        <li key={card.id}>
          <Link
            href={card.href}
            className="group flex min-h-11 items-center gap-4 rounded-xl bg-surface p-5 shadow-card transition-[background] duration-(--duration-hover) hover:bg-row-hover"
          >
            <span className="flex size-12 flex-none items-center justify-center rounded-full bg-primary-tint text-primary">
              <Icon name="household" className="size-6" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="text-lg leading-[26px] font-bold [overflow-wrap:anywhere]">{card.name}</h2>
                {card.isDemo && (
                  <span className="rounded-full bg-warn-tint px-2.5 text-pill leading-5 font-semibold text-warn">Demo</span>
                )}
                {card.isAdmin && (
                  <span className="rounded-full bg-primary-tint px-2.5 text-pill leading-5 font-semibold text-primary">
                    Admin
                  </span>
                )}
              </div>
              <span className="text-sm text-muted tabular-nums">
                {card.membersLabel}
                {card.pendingInvitesLabel && <> · {card.pendingInvitesLabel}</>}
              </span>
              {card.isDemo && (
                <span className="text-sm text-muted">Sample data. Switch between people to try every side of a swap.</span>
              )}
            </div>
            <Icon name="arrow" className="text-muted transition-transform duration-(--duration-hover) group-hover:translate-x-0.5 group-hover:text-primary" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
