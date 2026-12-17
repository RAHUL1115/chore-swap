"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { HOUSEHOLDS_PATH, householdPath, SIGN_IN_PATH } from "@/lib/auth/routes";
import { ASK_FOR_NEW_INVITE } from "@/lib/household/errors";
import type { InviteView } from "@/lib/household/invite";
import { joinHousehold } from "@/lib/household/join";
import { localToday } from "@/lib/household/today";
import { AuthCard, TextLink } from "@/components/auth/auth-card";
import { SignInForm } from "@/components/auth/sign-in-form";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";

const CLOSED_TITLE = {
  used: "This Invite has already been used",
  cancelled: "This Invite was cancelled",
  expired: "This Invite has expired",
} as const;

/** The Invite page: join by signing up or signing in, or why the link can't be used. */
export function InvitePanel({ token, signedIn, view }: { token: string; signedIn: boolean; view: InviteView }) {
  const router = useRouter();
  // Kept across the refresh that follows a failed join, which re-reads the Invite.
  const [failure, setFailure] = useState<string | null>(null);

  async function join() {
    setFailure(null);
    const result = await joinHousehold(createClient(), token, localToday());
    if (result.ok) return router.replace(householdPath(result.householdId));
    setFailure(result.message);
    router.refresh();
  }

  const alert = failure && <FormAlert>{failure}</FormAlert>;
  const elsewhere = signedIn ? (
    <TextLink href={HOUSEHOLDS_PATH}>Go to your Households</TextLink>
  ) : (
    <TextLink href={SIGN_IN_PATH}>Sign in to Chore Swap</TextLink>
  );

  switch (view.kind) {
    case "join":
      return (
        <AuthCard
          title={`Join ${view.householdName}`}
          intro={`${view.inviterName} invited you to share chores in ${view.householdName}.`}
        >
          <div className="flex flex-col gap-5">
            {alert}
            {view.signedIn ? (
              <JoinButton name={view.householdName} onJoin={join} />
            ) : (
              <SignUpOrIn email={view.email} onSignedIn={join} />
            )}
          </div>
        </AuthCard>
      );
    case "wrong-email":
      return (
        <AuthCard title="This Invite is for a different email" footer={elsewhere}>
          <div className="flex flex-col gap-5">
            {alert}
            <p>
              The Invite to {view.householdName} was sent to <strong className="break-all">{view.email}</strong>, but
              you&apos;re signed in as <strong className="break-all">{view.signedInAs}</strong>. Sign out, then sign up
              or sign in with the email it was sent to.
            </p>
            <SignOutButton />
          </div>
        </AuthCard>
      );
    case "closed":
      return (
        <AuthCard title={CLOSED_TITLE[view.reason]} footer={view.open ? undefined : elsewhere}>
          <div className="flex flex-col gap-5">
            {view.open ? (
              <>
                <p>You&apos;re a Member of {view.open.name}.</p>
                <Link href={householdPath(view.open.id)} className={`${button.primary} min-h-12 w-full`}>
                  Open {view.open.name}
                </Link>
              </>
            ) : (
              <p>
                It was for {view.householdName}. {ASK_FOR_NEW_INVITE}
              </p>
            )}
          </div>
        </AuthCard>
      );
    case "unknown":
      return (
        <AuthCard title="This Invite link isn't valid" footer={elsewhere}>
          <p>Check that you copied the whole link. If it still doesn&apos;t work, ask for a new Invite.</p>
        </AuthCard>
      );
  }
}

function JoinButton({ name, onJoin }: { name: string; onJoin: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`${button.primary} min-h-12 w-full`}
      disabled={busy}
      aria-busy={busy}
      onClick={async () => {
        setBusy(true);
        await onJoin();
        setBusy(false);
      }}
    >
      {busy ? "Joining…" : `Join ${name}`}
    </button>
  );
}

/** Sign up (the default) or sign in, with the Invite's email filled in and fixed. */
function SignUpOrIn({ email, onSignedIn }: { email: string; onSignedIn: () => Promise<void> }) {
  const [mode, setMode] = useState<"sign-up" | "sign-in">("sign-up");
  const switchTo = (next: typeof mode, label: string) => (
    <button
      type="button"
      onClick={() => setMode(next)}
      className="inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
    >
      {label}
    </button>
  );
  return mode === "sign-up" ? (
    <>
      <h2 className="text-lg font-bold">Create your Account</h2>
      <SignUpForm key="sign-up" inviteEmail={email} onSignedIn={onSignedIn} />
      <p className="text-center text-muted">Already have an Account? {switchTo("sign-in", "Sign in instead")}</p>
    </>
  ) : (
    <>
      <h2 className="text-lg font-bold">Sign in to join</h2>
      <SignInForm key="sign-in" inviteEmail={email} onSignedIn={onSignedIn} />
      <p className="text-center text-muted">New to Chore Swap? {switchTo("sign-up", "Create an Account")}</p>
    </>
  );
}

function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`${button.secondary} min-h-12 w-full`}
      disabled={busy}
      aria-busy={busy}
      onClick={async () => {
        setBusy(true);
        await createClient().auth.signOut();
        router.refresh();
      }}
    >
      {busy ? "Signing out…" : "Sign out"}
    </button>
  );
}
