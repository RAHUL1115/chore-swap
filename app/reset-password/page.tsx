import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { isRecoverySession, RECOVERY_COOKIE } from "@/lib/auth/recovery";
import { FORGOT_PASSWORD_PATH } from "@/lib/auth/routes";
import { AuthCard, TextLink } from "@/components/auth/auth-card";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { RECOVERY_EXPIRED } from "@/lib/auth/forms";
import { FormAlert } from "@/components/ui/field";

export const metadata: Metadata = { title: "Choose a new password · Chore Swap", referrer: "no-referrer" };

const freshLink = (
  <>
    Link not working? <TextLink href={FORGOT_PASSWORD_PATH}>Request a fresh link</TextLink>
  </>
);

/** Choose a new password, only in a session a validated recovery link opened. */
export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <AuthCard title="Choose a new password">
          <p role="status" className="text-muted">
            Checking your link…
          </p>
        </AuthCard>
      }
    >
      <ResetPassword />
    </Suspense>
  );
}

async function ResetPassword() {
  const marker = (await cookies()).get(RECOVERY_COOKIE)?.value;
  const { data } = await (await createClient()).auth.getClaims();
  if (!isRecoverySession(marker, data?.claims?.sub)) {
    return (
      <AuthCard title="This link can't be used" footer={freshLink}>
        <FormAlert>{RECOVERY_EXPIRED}</FormAlert>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a new password" intro="Pick a new password for your Account." footer={freshLink}>
      <ResetPasswordForm />
    </AuthCard>
  );
}
