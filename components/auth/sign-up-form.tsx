"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { authErrorFor, checkSignUp, PASSWORD_MIN, type AuthFormError } from "@/lib/auth/forms";
import { START_PATH } from "@/lib/auth/routes";
import type { AuthFormProps } from "./auth-card";
import { Field, FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";

const FIELDS = ["email", "displayName", "password"] as const;

/** Email, display name and password. On success the person lands in their Demo household. */
export function SignUpForm({ inviteEmail, onSignedIn }: AuthFormProps = {}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<AuthFormError>({});
  const [busy, setBusy] = useState(false);

  function showErrors(next: AuthFormError) {
    setErrors(next);
    const first = FIELDS.find((f) => next[f]);
    if (first) form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const checked = checkSignUp({
      email: String(data.get("email") ?? ""),
      displayName: String(data.get("displayName") ?? ""),
      password: String(data.get("password") ?? ""),
    });
    if (!checked.ok) return showErrors(checked.errors);

    setBusy(true);
    setErrors({});
    const { email, displayName, password } = checked.values;
    const { data: result, error } = await createClient().auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });
    if (error || !result.session) {
      setBusy(false);
      return showErrors(error ? authErrorFor("sign-up", error.code) : authErrorFor("sign-up", undefined));
    }
    // /start creates the Demo household (with this browser's date) and opens it.
    if (onSignedIn) return onSignedIn();
    router.replace(START_PATH);
    router.refresh();
  }

  return (
    <form ref={form} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      {errors.form && <FormAlert>{errors.form}</FormAlert>}
      <Field
        id="sign-up-email"
        name="email"
        type="email"
        label="Email"
        autoComplete="email"
        error={errors.email}
        {...(inviteEmail && { defaultValue: inviteEmail, readOnly: true, hint: "The email this Invite was sent to." })}
      />
      <Field
        id="sign-up-name"
        name="displayName"
        type="text"
        label="Your name"
        autoComplete="name"
        hint="Shown to people in your Households."
        error={errors.displayName}
      />
      <Field
        id="sign-up-password"
        name="password"
        type="password"
        label="Password"
        autoComplete="new-password"
        hint={`At least ${PASSWORD_MIN} characters.`}
        error={errors.password}
      />
      <button type="submit" className={`${button.primary} min-h-12 w-full`} disabled={busy} aria-busy={busy}>
        {busy ? "Creating your Account…" : "Create Account"}
      </button>
    </form>
  );
}
