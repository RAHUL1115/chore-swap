"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { checkRecoveryRequest } from "@/lib/auth/forms";
import { recoveryCallbackUrl, recoveryRequestOutcome } from "@/lib/auth/recovery";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";

/** Supabase accepts one recovery email per address a minute; the form waits as long for everyone. */
const COOLDOWN_SECONDS = 60;

/**
 * Asks Supabase to email a recovery link. Every address gets the same
 * acknowledgement, so the page never reveals who has an Account.
 */
export function ForgotPasswordForm({ linkFailed }: { linkFailed: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const sentNote = useRef<HTMLDivElement>(null);
  const [emailError, setEmailError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [sentTo, setSentTo] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [failedLink, setFailedLink] = useState(linkFailed);

  // A link Supabase rejected keeps its details in the fragment through the
  // callback's redirect. Drop them from the address bar so they aren't kept
  // in history or shared.
  useEffect(() => {
    if (/(^|[#&])(error|error_code|access_token|refresh_token)=/.test(window.location.hash)) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const checked = checkRecoveryRequest({ email: String(new FormData(e.currentTarget).get("email") ?? "") });
    if (!checked.ok) {
      setEmailError(checked.errors.email);
      form.current?.querySelector<HTMLInputElement>('[name="email"]')?.focus();
      return;
    }

    setBusy(true);
    setEmailError(undefined);
    setFormError(undefined);
    const { error } = await createClient().auth.resetPasswordForEmail(checked.values.email, {
      redirectTo: recoveryCallbackUrl(window.location.origin),
    });
    setBusy(false);

    const outcome = recoveryRequestOutcome(error);
    if (outcome === "throttled") return setFormError("Too many requests. Wait a minute, then try again.");
    if (outcome === "offline") return setFormError("Something went wrong. Check your connection and try again.");
    setSentTo(checked.values.email);
    setFailedLink(false);
    setWait(COOLDOWN_SECONDS);
    requestAnimationFrame(() => sentNote.current?.focus());
  }

  return (
    <form ref={form} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      {failedLink && !sentTo && (
        <FormAlert>That link has expired or was already used. Request a fresh link below.</FormAlert>
      )}
      {formError && <FormAlert>{formError}</FormAlert>}
      <div role="status">
        {sentTo && (
          <div
            ref={sentNote}
            tabIndex={-1}
            className="flex gap-2.5 rounded-md bg-primary-tint px-4 py-3.5 text-sm font-semibold text-primary"
          >
            <Icon name="check" className="mt-px" />
            <p>
              If an Account uses {sentTo}, we&rsquo;ve emailed it a link to choose a new password. Open it in this
              browser. The link works once and expires after an hour.
            </p>
          </div>
        )}
      </div>
      <Field id="recovery-email" name="email" type="email" label="Email" autoComplete="email" error={emailError} />
      <button
        type="submit"
        className={`${button.primary} min-h-12 w-full`}
        disabled={busy || wait > 0}
        aria-busy={busy}
      >
        {busy ? "Sending…" : wait > 0 ? `Send another link in ${wait}s` : sentTo ? "Send another link" : "Send link"}
      </button>
    </form>
  );
}
