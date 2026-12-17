"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { CHANGE_PASSWORD_PATH, SIGN_IN_PATH } from "@/lib/auth/routes";
import { Icon } from "@/components/ui/icons";
import { iconButton, menuItem } from "@/components/ui/styles";

/** The Account button at the end of the header: Change password and Sign out. */
export function AccountMenu() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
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

  async function signOut() {
    setSigningOut(true);
    await createClient().auth.signOut();
    router.replace(SIGN_IN_PATH);
    router.refresh();
  }

  return (
    <div ref={wrapper} className="relative flex-none">
      <button
        ref={trigger}
        type="button"
        className={iconButton}
        aria-label="Account"
        title="Account"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="user" />
      </button>
      {open && (
        <div
          id={menuId}
          role="group"
          aria-label="Account"
          className="absolute top-[calc(100%+8px)] right-0 z-20 w-60 animate-up rounded-lg bg-surface p-2 shadow-popover"
        >
          <Link href={CHANGE_PASSWORD_PATH} className={menuItem} onClick={() => close(false)}>
            <Icon name="key" />
            Change password
          </Link>
          <button type="button" className={menuItem} disabled={signingOut} aria-busy={signingOut} onClick={signOut}>
            <Icon name="signOut" />
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}
