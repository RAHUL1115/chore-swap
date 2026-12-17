import type { InputHTMLAttributes } from "react";
import { Icon } from "./icons";

/** A labelled text input with its error beside it (design: `.lb`, `.in`, `.er`). */
export function Field({
  id,
  label,
  error,
  hint,
  ...input
}: { id: string; label: string; error?: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className="block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3.5 py-[11px] text-md placeholder:text-muted transition-[border-color] duration-(--duration-hover) aria-invalid:border-2 aria-invalid:border-danger aria-invalid:px-[13px] aria-invalid:py-2.5"
        {...input}
      />
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-2 text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-danger">
          <Icon name="alert" small />
          {error}
        </p>
      )}
    </div>
  );
}

/** A form-wide error (role="alert"), e.g. "Email or password is incorrect." */
export function FormAlert({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex gap-2.5 rounded-md bg-danger-tint px-4 py-3.5 text-sm font-semibold text-danger">
      <Icon name="alert" className="mt-px" />
      <p>{children}</p>
    </div>
  );
}
