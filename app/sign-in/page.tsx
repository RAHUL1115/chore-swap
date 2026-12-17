import type { Metadata } from "next";
import { AuthCard, TextLink } from "@/components/auth/auth-card";
import { SignInForm } from "@/components/auth/sign-in-form";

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
    </AuthCard>
  );
}
