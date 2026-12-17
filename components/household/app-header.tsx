"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { localToday } from "@/lib/household/today";
import { HOUSEHOLDS_PATH, SIGN_IN_PATH } from "@/lib/auth/routes";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Avatar } from "@/components/ui/avatar";
import { Icon } from "@/components/ui/icons";
import { Logo } from "@/components/ui/logo";
import { button, iconButton, menuItem } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import { useActingMember } from "./acting-member";
import { BottomNav, HeaderNav } from "./household-nav";

/** The app frame's header: a link back to the Households page, the Household name, the Demo label, "Viewing as" and sign out. */
export function AppHeader() {
  const { household } = useActingMember();

  return (
    <>
      <header className="flex h-15 items-center gap-1 bg-surface pr-2 pl-4 shadow-edge-b md:h-18 md:gap-8 md:px-[max(32px,calc((100%-1280px)/2))]">
        <div className="flex min-w-0 flex-1 items-center gap-1 md:gap-5">
          <Logo wordmarkClassName="max-md:sr-only" />
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center md:gap-2">
            {/* Phone: a 44px back chevron; desktop: the word "Households". */}
            <Link
              href={HOUSEHOLDS_PATH}
              className="inline-flex size-11 flex-none items-center justify-center rounded-sm text-muted transition-[background] duration-(--duration-hover) hover:bg-subtle hover:text-ink md:w-auto md:gap-1 md:pr-2.5 md:pl-1.5 md:text-sm md:font-semibold"
            >
              <Icon name="left" />
              <span className="max-md:sr-only">Households</span>
            </Link>
            <span aria-hidden="true" className="text-line-strong max-md:hidden">
              /
            </span>
            {/* Phone: the Demo label sits above the name so the whole name fits. */}
            <div aria-current="page" className="flex min-w-0 flex-col items-start md:flex-row md:items-center md:gap-2">
              {household.isDemo && (
                <span className="flex-none rounded-full bg-warn-tint px-2 text-xs leading-5 font-semibold text-warn md:px-2.5 md:text-pill">
                  Demo
                </span>
              )}
              <p className="max-w-full truncate text-sm font-bold md:text-base" title={household.name}>
                {household.name}
              </p>
            </div>
          </nav>
        </div>
        <HeaderNav />
        {household.isDemo && <ViewingAs />}
        <SignOutButton />
      </header>
      <BottomNav />
    </>
  );
}

function ViewingAs() {
  const toast = useToast();
  const { household, members, member, setMemberId, refetchAll } = useActingMember();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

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

  async function reset() {
    setResetting(true);
    const { error } = await createClient().rpc("reset_demo", { p_household: household.id, p_today: localToday() });
    setResetting(false);
    setConfirming(false);
    if (error) {
      toast.show({
        tone: "error",
        text:
          error.message === "invalid_today"
            ? "Couldn't reset the demo: check your device's date and time."
            : "Couldn't reset the demo. Nothing changed, so please try again.",
      });
      return;
    }
    refetchAll();
    router.refresh();
    toast.show({ text: "Demo restored to its starting point." });
  }

  if (!member) return null;
  return (
    <div ref={wrapper} className="relative flex-none">
      <button
        ref={trigger}
        type="button"
        className={`${button.secondary} gap-2 px-2.5`}
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Viewing as ${member.displayName}. Demo options`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="text-muted max-md:hidden">Viewing as</span>
        <Avatar name={member.displayName} colour={member.colour} />
        <span>{member.displayName}</span>
        <Icon name="down" small />
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute top-[calc(100%+8px)] right-0 z-20 w-74 animate-up rounded-lg bg-surface p-2 shadow-popover"
        >
          <p className="px-2.5 pt-1.5 pb-2 text-sm text-muted">
            <strong className="font-semibold text-ink">Viewing as.</strong> This is a demo: switch to see the board
            from anyone&apos;s side.
          </p>
          <div role="group" aria-label="Viewing as">
            {members.map((m) => (
              <button
                key={m.id}
                type="button"
                className={menuItem}
                aria-pressed={m.id === member.id}
                onClick={() => {
                  setMemberId(m.id);
                  close(true);
                }}
              >
                <Avatar name={m.displayName} colour={m.colour} />
                <span className="flex-1">{m.displayName}</span>
                {m.id === member.id && <Icon name="check" className="text-primary" />}
              </button>
            ))}
          </div>
          <hr className="my-2 border-line" />
          <button
            type="button"
            className={`${menuItem} text-danger`}
            onClick={() => {
              close(false);
              setConfirming(true);
            }}
          >
            <Icon name="hist" />
            Reset demo
          </button>
        </div>
      )}
      <AlertDialog
        open={confirming}
        title="Reset demo data?"
        cancelLabel="Keep my changes"
        confirmLabel={resetting ? "Resetting…" : "Reset demo"}
        busy={resetting}
        onCancel={() => {
          setConfirming(false);
          trigger.current?.focus();
        }}
        onConfirm={reset}
      >
        <p>
          This will restore the original chores, requests and activity. Your changes to the demo, and its activity
          log, will be removed.
        </p>
      </AlertDialog>
    </div>
  );
}

/** Signs out and returns to the sign-in page. */
export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={iconButton}
      aria-label="Sign out"
      title="Sign out"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await createClient().auth.signOut();
        router.replace(SIGN_IN_PATH);
        router.refresh();
      }}
    >
      <Icon name="signOut" />
    </button>
  );
}
