import type { Metadata } from "next";
import { AuthCard, TextLink } from "@/components/auth/auth-card";
import { SignInForm } from "@/components/auth/sign-in-form";
import { FORGOT_PASSWORD_PATH } from "@/lib/auth/routes";

export const metadata: Metadata = { title: "Sign in · Chore Swap" };

export default function SignInPage() {
  return (
    <AuthCard
      title="Sign in"
      footer={
        <>
          New to Chore Swap? <TextLink href="/sign-up">Create an Account</TextLink>
        </>
      }
    >
      <SignInForm />
      <p className="mt-4 text-center">
        <TextLink href={FORGOT_PASSWORD_PATH}>Forgot your password?</TextLink>
      </p>
    </AuthCard>
  );
}
