"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { trapTab } from "./focus-trap";
import { button } from "./styles";

/**
 * A centred confirmation dialog on the native <dialog>: modal, focus kept
 * inside, Escape cancels, and focus returns to the opener on close.
 */
export function AlertDialog({
  open,
  title,
  children,
  cancelLabel,
  confirmLabel,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  cancelLabel: string;
  confirmLabel: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onKeyDown={trapTab}
      className="m-auto w-[min(480px,100%-48px)] rounded-2xl bg-surface p-0 text-ink shadow-dialog backdrop:bg-scrim open:animate-scale backdrop:animate-fade"
    >
      <div className="flex flex-col gap-3 px-7 pt-6 pb-2">
        <h2 id={titleId} className="text-xl font-bold">
          {title}
        </h2>
        <div id={bodyId} className="text-muted">
          {children}
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-3 px-7 pt-4 pb-6">
        <button type="button" className={button.secondary} onClick={onCancel} disabled={busy} autoFocus>
          {cancelLabel}
        </button>
        <button type="button" className={button.danger} onClick={onConfirm} disabled={busy} aria-busy={busy}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
