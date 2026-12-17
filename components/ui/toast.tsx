"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Icon } from "./icons";

export interface ToastOptions {
  text: string;
  tone?: "info" | "error";
  /** An optional action, e.g. Undo, Try again or View. Choosing it dismisses the toast first. */
  action?: { label: string; onClick: () => void };
}

interface ToastMessage extends ToastOptions {
  /** Changes whenever a new message is shown, so the same text can show twice. */
  id: number;
}

interface ToastApi {
  /** Shows a toast, replacing whichever one is showing: there is only ever one. */
  show: (toast: ToastOptions) => void;
  dismiss: () => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** The Household's toasts. Every screen shows its messages through this one host. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside ToastProvider");
  return api;
}

/** Owns the single toast host for everything inside it. A new toast replaces the old one. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<ToastMessage | null>(null);
  const nextId = useRef(0);
  const show = useCallback((toast: ToastOptions) => setMessage({ ...toast, id: ++nextId.current }), []);
  const dismiss = useCallback(() => setMessage(null), []);
  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  // A toast belongs to the screen that raised it: leaving that screen clears it.
  const pathname = usePathname();
  const [shownOn, setShownOn] = useState(pathname);
  if (shownOn !== pathname) {
    setShownOn(pathname);
    setMessage(null);
  }

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastHost message={message} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

const AUTO_DISMISS_MS = 7000;

/**
 * The design's toast: bottom centre, in a polite live region. Info toasts
 * dismiss after 7s (paused while hovered or focused); error toasts stay.
 */
function ToastHost({ message, onDismiss }: { message: ToastMessage | null; onDismiss: () => void }) {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!message || message.tone === "error" || held) return;
    const timer = setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [message, held, onDismiss]);

  const error = message?.tone === "error";
  const action = message?.action;
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[100px] z-30 md:bottom-7 flex justify-center px-3">
      {message && (
        <div
          key={message.id}
          onMouseEnter={() => setHeld(true)}
          onMouseLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          className={`pointer-events-auto flex min-h-14 w-full max-w-[min(560px,100%)] animate-toast items-center gap-3 rounded-lg py-1.5 pr-1.5 pl-[18px] text-sm font-semibold ${
            error ? "bg-danger-tint text-danger shadow-toast inset-shadow-ring-danger" : "bg-ink text-white shadow-toast"
          }`}
        >
          {error && <Icon name="alert" />}
          <p className="flex-1">{message.text}</p>
          {action && (
            <button
              type="button"
              onClick={() => {
                setHeld(false);
                onDismiss();
                action.onClick();
              }}
              className={`min-h-11 flex-none rounded-sm px-3 font-bold ${
                error ? "text-danger hover:bg-danger/10" : "text-accent hover:bg-white/10"
              }`}
            >
              {action.label}
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => {
              setHeld(false);
              onDismiss();
            }}
            className="inline-flex size-11 flex-none items-center justify-center rounded-sm hover:bg-white/10"
          >
            <Icon name="x" />
          </button>
        </div>
      )}
    </div>
  );
}
