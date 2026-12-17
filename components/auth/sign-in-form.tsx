"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { authErrorFor, checkSignIn, type AuthFormError } from "@/lib/auth/forms";
import { START_PATH } from "@/lib/auth/routes";
import type { AuthFormProps } from "./auth-card";
import { Field, FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";

const FIELDS = ["email", "password"] as const;

/** Email and password. What was typed stays in the fields when sign-in fails. */
export function SignInForm({ inviteEmail, onSignedIn }: AuthFormProps = {}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<AuthFormError>({});
  const [busy, setBusy] = useState(false);

  function showErrors(next: AuthFormError) {
    setErrors(next);
    const first = FIELDS.find((f) => next[f]) ?? (next.form ? "email" : undefined);
    if (first) form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const checked = checkSignIn({
      email: String(data.get("email") ?? ""),
      password: String(data.get("password") ?? ""),
    });
    if (!checked.ok) return showErrors(checked.errors);

    setBusy(true);
    setErrors({});
    const { error } = await createClient().auth.signInWithPassword(checked.values);
    if (error) {
      setBusy(false);
      return showErrors(authErrorFor("sign-in", error.code));
    }
    if (onSignedIn) return onSignedIn();
    router.replace(START_PATH);
    router.refresh();
  }

  return (
    <form ref={form} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      {errors.form && <FormAlert>{errors.form}</FormAlert>}
      <Field
        id="sign-in-email"
        name="email"
        type="email"
        label="Email"
        autoComplete="email"
        error={errors.email}
        {...(inviteEmail && { defaultValue: inviteEmail, readOnly: true, hint: "The email this Invite was sent to." })}
      />
      <Field
        id="sign-in-password"
        name="password"
        type="password"
        label="Password"
        autoComplete="current-password"
        error={errors.password}
      />
      <button type="submit" className={`${button.primary} min-h-12 w-full`} disabled={busy} aria-busy={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
