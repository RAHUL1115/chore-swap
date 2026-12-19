"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRequests } from "@/components/requests/requests-provider";
import { Icon, type IconName } from "@/components/ui/icons";
import { needsReplyLabel } from "@/lib/requests";
import { TOUR_HOOK, type TourHook } from "@/lib/tour";
import { useActingMember } from "./acting-member";

interface NavItem {
  /** The guided tour's hook on this link, if it has one. */
  tour?: TourHook;
  href: string;
  label: string;
  icon: IconName;
  count?: number;
  /** Header only: the phone's tab bar has no room, so the board links to it instead. */
  headerOnly?: boolean;
}

function useNavItems(): { items: NavItem[]; current: string; boardHref: string } {
  const { household } = useActingMember();
  const { needsReply } = useRequests();
  const pathname = usePathname();
  const base = `/h/${household.id}`;
  return {
    boardHref: base,
    current: pathname.replace(/\/$/, ""),
    items: [
      { tour: TOUR_HOOK.boardLink, href: base, label: "Board", icon: "board" },
      { tour: TOUR_HOOK.requestsLink, href: `${base}/requests`, label: "Requests", icon: "inbox", count: needsReply },
      { href: `${base}/schedules`, label: "Schedules", icon: "repeat", headerOnly: true },
      { href: `${base}/money`, label: "Money", icon: "wallet" },
      { tour: TOUR_HOOK.activityLink, href: `${base}/activity`, label: "Activity", icon: "hist" },
      // Rename and votes: real Households only.
      ...(household.isDemo
        ? []
        : [{ href: `${base}/household`, label: "Household", icon: "household" } satisfies NavItem]),
    ],
  };
}

function CountBadge({ count, className = "" }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      className={`inline-flex h-5 min-w-5 animate-pop items-center justify-center rounded-full bg-info px-1.5 text-xs font-bold text-white tabular-nums ${className}`}
    >
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{needsReplyLabel(count)}</span>
    </span>
  );
}

/** Desktop: Board / Requests / Schedules / Money / Activity / Household in the header. */
export function HeaderNav() {
  const { items, current } = useNavItems();
  return (
    <nav aria-label="Main" className="flex gap-1 max-md:hidden">
      {items.map((item) => {
        const active = current === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            data-tour={item.tour}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-11 items-center gap-2 rounded-sm px-3.5 text-sm font-semibold transition-[background] duration-(--duration-hover) ${
              active ? "bg-primary-tint text-primary" : "text-muted hover:bg-subtle hover:text-ink"
            }`}
          >
            <Icon name={item.icon} />
            {item.label}
            {item.count !== undefined && <CountBadge count={item.count} />}
          </Link>
        );
      })}
    </nav>
  );
}

/** Phone: the bottom tab bar. On the board it leaves room for the Add chore button. */
export function BottomNav() {
  const { items: all, current, boardHref } = useNavItems();
  const items = all.filter((item) => !item.headerOnly);
  return (
    <nav
      aria-label="Main"
      className={`fixed inset-x-0 bottom-0 z-10 flex gap-1 bg-surface pt-3 pb-[max(20px,env(safe-area-inset-bottom))] pl-3 shadow-edge-t md:hidden ${
        current === boardHref ? "pr-[92px]" : "pr-3"
      }`}
    >
      {items.map((item) => {
        const active = current === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            data-tour={item.tour}
            aria-current={active ? "page" : undefined}
            className={`relative flex h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-md text-xs font-semibold ${
              active ? "bg-primary-tint text-primary" : "text-muted"
            }`}
          >
            <Icon name={item.icon} className="size-6" />
            {item.label}
            {item.count !== undefined && <CountBadge count={item.count} className="absolute top-0.5 left-[calc(50%+6px)]" />}
          </Link>
        );
      })}
    </nav>
  );
}
