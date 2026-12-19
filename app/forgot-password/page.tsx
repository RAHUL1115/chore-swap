import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard, TextLink } from "@/components/auth/auth-card";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { SIGN_IN_PATH } from "@/lib/auth/routes";

export const metadata: Metadata = { title: "Forgot password · Chore Swap", referrer: "no-referrer" };

/** Request a recovery link while signed out. ?link=expired: a recovery link didn't work. */
export default function ForgotPasswordPage({ searchParams }: PageProps<"/forgot-password">) {
  return (
    <AuthCard
      title="Forgot your password?"
      intro="Enter the email you sign in with. We'll send a link to choose a new password."
      footer={
        <>
          Remembered it? <TextLink href={SIGN_IN_PATH}>Sign in</TextLink>
        </>
      }
    >
      <Suspense fallback={<ForgotPasswordForm linkFailed={false} />}>
        <Form searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}

async function Form({ searchParams }: { searchParams: PageProps<"/forgot-password">["searchParams"] }) {
  const { link } = await searchParams;
  return <ForgotPasswordForm linkFailed={link === "expired"} />;
}
