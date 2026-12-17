"use client";

import { useRef, useState, type FormEvent } from "react";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { authErrorFor, checkNewPassword, PASSWORD_MIN, type AuthFormError } from "@/lib/auth/forms";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";

const FIELDS = ["password", "confirm"] as const;

/**
 * The new password, typed twice. Supabase's own user update changes the
 * password of the signed-in Account only, so nobody can change anyone else's.
 */
export function ChangePasswordForm() {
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
    setChanged(false);
    const data = new FormData(e.currentTarget);
    const checked = checkNewPassword({
      password: String(data.get("password") ?? ""),
      confirm: String(data.get("confirm") ?? ""),
    });
    if (!checked.ok) return showErrors(checked.errors);

    setBusy(true);
    setErrors({});
    const { error } = await createClient().auth.updateUser({ password: checked.values.password });
    setBusy(false);
    if (error) {
      const code = error.code ?? (isAuthSessionMissingError(error) ? "session_not_found" : undefined);
      return showErrors(authErrorFor("change-password", code));
    }
    form.current?.reset();
    setChanged(true);
    // Let the message render, then move focus to it so it is read out.
    requestAnimationFrame(() => done.current?.focus());
  }

  return (
    <form ref={form} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      {errors.form && <FormAlert>{errors.form}</FormAlert>}
      <div role="status">
        {changed && (
          <div
            ref={done}
            tabIndex={-1}
            className="flex gap-2.5 rounded-md bg-primary-tint px-4 py-3.5 text-sm font-semibold text-primary"
          >
            <Icon name="check" className="mt-px" />
            <p>Password changed. Use your new password next time you sign in.</p>
          </div>
        )}
      </div>
      <Field
        id="new-password"
        name="password"
        type="password"
        label="New password"
        autoComplete="new-password"
        hint={`At least ${PASSWORD_MIN} characters.`}
        error={errors.password}
      />
      <Field
        id="confirm-password"
        name="confirm"
        type="password"
        label="Type it again"
        autoComplete="new-password"
        error={errors.confirm}
      />
      <button type="submit" className={`${button.primary} min-h-12 w-full`} disabled={busy} aria-busy={busy}>
        {busy ? "Changing password…" : "Change password"}
      </button>
    </form>
  );
}
