"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { trapTab } from "./focus-trap";
import { Icon } from "./icons";
import { iconButton } from "./styles";

/**
 * Details and forms: a bottom sheet on phone and a right-hand side panel on
 * desktop, so the board stays in view (stories 77–78). Built on the native
 * modal <dialog>: Tab cycles inside and Escape closes it. The caller returns
 * focus to whatever opened it.
 */
export function Panel({
  open,
  title,
  busy,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Start on the first field rather than the Close button.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onKeyDown={trapTab}
      onClick={(e) => {
        // A click on the backdrop lands on the <dialog> itself.
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className={
        "fixed m-0 mt-auto max-h-[92dvh] w-full max-w-none flex-col rounded-t-2xl bg-surface p-0 text-ink shadow-dialog " +
        "backdrop:bg-scrim open:flex open:animate-sheet backdrop:animate-fade " +
        "md:mt-0 md:ml-auto md:h-dvh md:max-h-dvh md:w-[520px] md:rounded-none md:rounded-l-2xl md:open:animate-panel"
      }
    >
      {open && (
        <>
          <div className="flex flex-none items-center gap-3 px-5 pt-4 pb-3 shadow-edge-b md:px-7 md:pt-6 md:pb-4">
            <h2 id={titleId} className="flex-1 text-xl font-bold">
              {title}
            </h2>
            <button type="button" className={iconButton} aria-label="Close" onClick={onClose} disabled={busy}>
              <Icon name="x" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 md:px-7">{children}</div>
          <div className="flex flex-none gap-3 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] shadow-edge-t md:justify-end md:px-7 md:pb-6 max-md:[&>*]:flex-1">
            {footer}
          </div>
        </>
      )}
    </dialog>
  );
}
