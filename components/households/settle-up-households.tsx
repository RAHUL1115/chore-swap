import Link from "next/link";
import { settlePath } from "@/lib/auth/routes";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";

export interface SettleUpHousehold {
  id: string;
  name: string;
}

/**
 * Households the person left with something still open (a balance, a pending
 * repayment or a Dispute). Each opens a limited view of only those items
 * (ADR 0002); it disappears once they're settled.
 */
export function SettleUpHouseholds({ households }: { households: SettleUpHousehold[] }) {
  if (households.length === 0) return null;
  return (
    <section aria-labelledby="settle-up-title" className="flex flex-col gap-3 rounded-xl bg-surface p-5 shadow-card">
      <div className="flex flex-col gap-1">
        <h2 id="settle-up-title" className="text-lg leading-[26px] font-bold">
          Still to settle
        </h2>
        <p className="text-muted">You left these with money still open. Settle it with the people concerned.</p>
      </div>
      <ul className="flex flex-col gap-2">
        {households.map((h) => (
          <li key={h.id} className="flex flex-wrap items-center gap-3">
            <span className="flex-1 font-semibold [overflow-wrap:anywhere]">{h.name}</span>
            <Link href={settlePath(h.id)} className={button.secondary}>
              <Icon name="wallet" />
              Settle up
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
