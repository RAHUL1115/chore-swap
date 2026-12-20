"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { Icon } from "@/components/ui/icons";
import { iconButton } from "@/components/ui/styles";
import { useActingMember } from "./acting-member";
import { useLiveData } from "./live-updates";

interface Notice {
  id: number;
  summary: string;
  createdAt: string;
  read: boolean;
}

// The newest notices shown; older ones stay in the Activity log.
const SHOWN = 20;

const timeFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * The header's notices for this Household (votes, outcomes, renames, joins):
 * the person's own, newest first, with an unread count. Opening the list
 * marks what it shows as read. Real Households only.
 */
export function NotificationsButton() {
  const { household, dataVersion } = useActingMember();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const load = useCallback(async (): Promise<Notice[]> => {
    const { data, error } = await createClient()
      .from("notifications")
      .select("id, summary, created_at, read_at")
      .eq("household_id", household.id)
      .order("id", { ascending: false })
      .limit(SHOWN);
    if (error) throw error;
    return data.map((n) => ({ id: n.id, summary: n.summary, createdAt: n.created_at, read: n.read_at !== null }));
  }, [household.id]);
  const { data, refetch } = useLiveData(load, dataVersion);
  const unread = (data ?? []).filter((n) => !n.read);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    const onPointer = (e: PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, close]);

  if (household.isDemo) return null;

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread.length) {
      void createClient()
        .rpc("mark_notifications_read", { p_ids: unread.map((n) => n.id) })
        .then(() => refetch());
    }
  }

  const label = unread.length ? `Notifications, ${unread.length} unread` : "Notifications";
  return (
    <div ref={wrapper} className="relative flex-none">
      <button
        ref={trigger}
        type="button"
        className={`${iconButton} relative`}
        aria-expanded={open}
        aria-controls={listId}
        aria-label={label}
        title="Notifications"
        onClick={toggle}
      >
        <Icon name="inbox" />
        {unread.length > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-1 right-1 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-info px-1 text-2xs font-bold text-white tabular-nums"
          >
            {unread.length}
          </span>
        )}
      </button>
      {open && (
        <div
          id={listId}
          className="absolute top-[calc(100%+8px)] right-0 z-20 w-80 max-w-[calc(100vw-24px)] animate-up rounded-lg bg-surface p-2 shadow-popover"
        >
          <p className="px-2.5 pt-1.5 pb-2 text-sm font-semibold">Notifications</p>
          {!data?.length ? (
            <p className="px-2.5 pb-2 text-sm text-muted">Nothing yet.</p>
          ) : (
            <ul className="flex max-h-96 flex-col overflow-y-auto">
              {data.map((n) => (
                <li key={n.id} className="flex gap-2 rounded-item px-2.5 py-2 text-sm">
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 size-2 flex-none rounded-full ${n.read ? "bg-transparent" : "bg-info"}`}
                  />
                  <div className="min-w-0">
                    <p className="break-words">{n.summary}</p>
                    <p className="text-xs text-muted">
                      <time dateTime={n.createdAt}>{timeFormat.format(new Date(n.createdAt))}</time>
                      {!n.read && <span className="sr-only"> (new)</span>}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <hr className="my-2 border-line" />
          <Link
            href={`/h/${household.id}/household`}
            className="flex min-h-11 items-center rounded-item px-2.5 text-sm font-semibold text-primary hover:bg-subtle"
            onClick={() => close(false)}
          >
            Open votes
          </Link>
        </div>
      )}
    </div>
  );
}
