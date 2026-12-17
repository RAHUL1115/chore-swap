"use client";

import { useEffect, useState } from "react";
import { Icon } from "./icons";

export interface ToastMessage {
  /** Changes whenever a new message is shown, so the same text can show twice. */
  id: number;
  text: string;
  tone?: "info" | "error";
}

const AUTO_DISMISS_MS = 7000;

/**
 * The design's toast: bottom centre, in a polite live region. Info toasts
 * dismiss after 7s (paused while hovered or focused); error toasts stay.
 */
export function Toast({ message, onDismiss }: { message: ToastMessage | null; onDismiss: () => void }) {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!message || message.tone === "error" || held) return;
    const timer = setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [message, held, onDismiss]);

  const error = message?.tone === "error";
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-7 z-30 flex justify-center px-3">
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
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={onDismiss}
            className="inline-flex size-11 flex-none items-center justify-center rounded-sm hover:bg-white/10"
          >
            <Icon name="x" />
          </button>
        </div>
      )}
    </div>
  );
}
