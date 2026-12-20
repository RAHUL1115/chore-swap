"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { setRecoveredPassword } from "@/app/reset-password/actions";
import { PASSWORD_MIN, type AuthFormError } from "@/lib/auth/forms";
import { START_PATH } from "@/lib/auth/routes";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";

const FIELDS = ["password", "confirm"] as const;

/** The new password, typed twice, for the Account a recovery link signed in. */
export function ResetPasswordForm() {
  const form = useRef<HTMLFormElement>(null);
  const done = useRef<HTMLDivElement>(null);
  const [errors, setErrors] = useState<AuthFormError>({});
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);

  function showErrors(next: AuthFormError) {
    setErrors(next);
    const first = FIELDS.find((f) => next[f]) ?? (next.form ? "password" : undefined);
    if (first) form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setErrors({});
    let result: Awaited<ReturnType<typeof setRecoveredPassword>>;
    try {
      result = await setRecoveredPassword({
        password: String(data.get("password") ?? ""),
        confirm: String(data.get("confirm") ?? ""),
      });
    } catch {
      result = { ok: false, errors: { form: "Something went wrong. Check your connection and try again." } };
    }
    setBusy(false);
    if (!result.ok) return showErrors(result.errors);
    setChanged(true);
    requestAnimationFrame(() => done.current?.focus());
  }

  if (changed) {
    return (
      <div className="flex flex-col gap-5">
        <div
          ref={done}
          tabIndex={-1}
          role="status"
          className="flex gap-2.5 rounded-md bg-primary-tint px-4 py-3.5 text-sm font-semibold text-primary"
        >
          <Icon name="check" className="mt-px" />
          <p>Password changed. You&rsquo;re signed in; use your new password next time.</p>
        </div>
        <Link href={START_PATH} className={`${button.primary} min-h-12 w-full`}>
          Continue
        </Link>
      </div>
    );
  }

  return (
    <form ref={form} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      {errors.form && <FormAlert>{errors.form}</FormAlert>}
      <Field
        id="reset-password"
        name="password"
        type="password"
        label="New password"
        autoComplete="new-password"
        hint={`At least ${PASSWORD_MIN} characters.`}
        error={errors.password}
      />
      <Field
        id="reset-confirm"
        name="confirm"
        type="password"
        label="Type it again"
        autoComplete="new-password"
        error={errors.confirm}
      />
      <button type="submit" className={`${button.primary} min-h-12 w-full`} disabled={busy} aria-busy={busy}>
        {busy ? "Saving…" : "Set new password"}
      </button>
    </form>
  );
}
