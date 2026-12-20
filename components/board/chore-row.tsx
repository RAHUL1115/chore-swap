"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { Icon, type IconName } from "@/components/ui/icons";
import { button, iconButton, menuItem } from "@/components/ui/styles";
import { points, type BoardRow } from "@/lib/board";
import { TOUR_HOOK } from "@/lib/tour";

export type RowAction = "details" | "edit" | "assign" | "toggle-done" | "delete" | "request-swap" | "request-cover";

const pill = "inline-flex items-center gap-1 rounded-full px-2 text-pill font-semibold";

/** One Chore on the board. Every action reports back with the element to return focus to. */
export function ChoreRow({
  row,
  busy,
  canRequestSwap,
  canRequestCover = false,
  requestHref,
  tourHook,
  onAction,
}: {
  row: BoardRow;
  /** Demo household: the guided tour's hook(s) on this row, space-separated. */
  tourHook?: string;
  busy: boolean;
  /** T8 turns this on once the swap flow exists. */
  canRequestSwap: boolean;
  /** The Cover request flow exists: the Assignee may ask for cover on an unfinished Chore in no pending request. */
  canRequestCover?: boolean;
  /** Where a "Swap pending" badge links to; plain text until Requests exists. */
  requestHref?: (requestId: string) => string;
  onAction: (action: RowAction, returnFocusTo: HTMLElement | null) => void;
}) {
  const { chore, assignee, isMine, canComplete, overdue, badge } = row;
  const moreRef = useRef<HTMLButtonElement>(null);
  const swappable = canRequestSwap && !chore.done && assignee !== null && badge === null;
  const coverable = canRequestCover && isMine && !chore.done && badge === null;
  const who = assignee ? `${assignee.displayName}${isMine ? " (you)" : ""}` : "Unassigned";

  return (
    <li data-tour={tourHook} className="flex items-center gap-1 py-2 pr-2 pl-1 md:gap-2 md:pr-3 md:pl-2">
      {canComplete ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={chore.done}
          aria-label={`${chore.name}, ${who}`}
          aria-disabled={busy || undefined}
          onClick={(e) => !busy && onAction("toggle-done", e.currentTarget)}
          className="group inline-flex size-11 flex-none items-center justify-center rounded-full"
        >
          <span
            className={`inline-flex size-[26px] items-center justify-center rounded-full transition-[background,box-shadow] duration-(--duration-select) ${
              chore.done
                ? "bg-primary text-white"
                : "inset-shadow-[0_0_0_2px_#79877F] group-hover:inset-shadow-[0_0_0_2px_#17634F]"
            }`}
          >
            {chore.done && <Icon name="check" small />}
          </span>
        </button>
      ) : (
        // Not yours to complete: show the state, never a control.
        <span className="inline-flex size-11 flex-none items-center justify-center" aria-hidden="true">
          {assignee && (
            <span
              className={`inline-flex size-[22px] items-center justify-center rounded-full ${
                chore.done ? "bg-line-strong text-white" : "inset-shadow-[0_0_0_2px_#E2E7E3]"
              }`}
            >
              {chore.done && <Icon name="check" small />}
            </span>
          )}
        </span>
      )}

      <div className="min-w-0 flex-1 py-1">
        <button
          type="button"
          onClick={(e) => onAction("details", e.currentTarget)}
          className={`block max-w-full truncate text-left text-md font-semibold hover:underline ${
            chore.done ? "text-muted line-through" : ""
          }`}
          aria-label={`${chore.name}${chore.done ? ", done" : ""}. Show details`}
        >
          {chore.name}
        </button>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5">
            {assignee ? (
              <Avatar name={assignee.displayName} colour={assignee.colour} size={24} />
            ) : (
              <span
                className="inline-flex size-6 items-center justify-center rounded-full bg-subtle"
                aria-hidden="true"
              >
                <Icon name="user" small />
              </span>
            )}
            {who}
          </span>
          <span className={`${pill} bg-subtle text-ink`}>{points(chore.effort)}</span>
          {chore.room && <span>{chore.room}</span>}
          {chore.done && (
            <span className={`${pill} bg-primary-tint text-primary`}>
              <Icon name="done" small />
              Done
            </span>
          )}
          {overdue && (
            <span className={`${pill} bg-danger-tint text-danger`}>
              <Icon name="alert" small />
              Overdue
            </span>
          )}
          {badge && <Badge kind={badge.kind} href={requestHref?.(badge.requestId)} />}
        </div>
      </div>

      {assignee === null && (
        <button
          type="button"
          className={`${button.secondary} px-3.5`}
          onClick={(e) => !busy && onAction("assign", e.currentTarget)}
          aria-disabled={busy || undefined}
          aria-label={`Assign ${chore.name}`}
        >
          Assign
        </button>
      )}
      {swappable && (
        <button
          type="button"
          className={`${button.ghost} px-3 max-md:size-11 max-md:px-0`}
          onClick={(e) => onAction("request-swap", e.currentTarget)}
          aria-label={isMine ? `Swap ${chore.name}` : `Ask to swap for ${chore.name}`}
        >
          <Icon name="swap" />
          <span className="max-md:hidden">Swap</span>
        </button>
      )}
      <RowMenu
        row={row}
        busy={busy}
        swappable={swappable}
        coverable={coverable}
        triggerRef={moreRef}
        onAction={(action) => onAction(action, moreRef.current)}
      />
    </li>
  );
}

function Badge({ kind, href }: { kind: "needs-reply" | "swap-pending" | "cover-pending"; href?: string }) {
  const content =
    kind === "needs-reply" ? (
      <>
        <Icon name="inbox" small />
        Needs your reply
      </>
    ) : (
      <>
        <Icon name="clock" small />
        {kind === "cover-pending" ? "Cover pending" : "Swap pending"}
      </>
    );
  const tone = kind === "needs-reply" ? "bg-info-tint text-info" : "bg-warn-tint text-warn";
  return href ? (
    <Link href={href} className={`${pill} ${tone} underline-offset-2 hover:underline`}>
      {content}
    </Link>
  ) : (
    <span className={`${pill} ${tone}`}>{content}</span>
  );
}

function RowMenu({
  row,
  busy,
  swappable,
  coverable,
  triggerRef,
  onAction,
}: {
  row: BoardRow;
  busy: boolean;
  swappable: boolean;
  coverable: boolean;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  onAction: (action: RowAction) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const { chore, assignee, isMine, canComplete } = row;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false);
    };
    const onFocus = (e: FocusEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("focusin", onFocus);
    };
  }, [open, triggerRef]);

  const items: { action: RowAction; icon: IconName; label: string; danger?: boolean }[] = [
    { action: "edit", icon: "pen", label: "Edit chore" },
    ...(assignee === null ? [{ action: "assign" as const, icon: "user" as const, label: "Assign chore" }] : []),
    ...(swappable
      ? [
          {
            action: "request-swap" as const,
            icon: "swap" as const,
            label: isMine ? "Propose a swap" : "Ask for this chore",
          },
        ]
      : []),
    ...(coverable ? [{ action: "request-cover" as const, icon: "cover" as const, label: "Ask for cover" }] : []),
    ...(canComplete
      ? [
          chore.done
            ? { action: "toggle-done" as const, icon: "undo" as const, label: "Undo completion" }
            : { action: "toggle-done" as const, icon: "check" as const, label: "Mark complete" },
        ]
      : []),
    { action: "delete", icon: "trash", label: "Delete chore", danger: true },
  ];

  return (
    <div ref={wrapper} className="relative flex-none">
      <button
        ref={triggerRef}
        type="button"
        className={iconButton}
        data-tour={TOUR_HOOK.choreMenu}
        aria-label={`More options for ${chore.name}`}
        aria-expanded={open}
        aria-controls={menuId}
        aria-disabled={busy || undefined}
        onClick={() => !busy && setOpen((o) => !o)}
      >
        <Icon name="more" className="stroke-3" />
      </button>
      {open && (
        <div
          id={menuId}
          data-tour-popover=""
          className="absolute top-[calc(100%+4px)] right-0 z-20 w-60 animate-up rounded-lg bg-surface p-2 shadow-popover"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              className={`${menuItem} ${item.danger ? "text-danger" : ""}`}
              onClick={() => {
                setOpen(false);
                onAction(item.action);
              }}
            >
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
