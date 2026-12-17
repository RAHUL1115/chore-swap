import type { Metadata } from "next";
import { AuthCard, TextLink } from "@/components/auth/auth-card";
import { SignUpForm } from "@/components/auth/sign-up-form";

export const metadata: Metadata = { title: "Create an Account · Chore Swap" };

export default function SignUpPage() {
  return (
    <AuthCard
      title="Create an Account"
      intro="You'll get your own Demo household with sample chores to try everything."
      footer={
        <>
          Already have an Account? <TextLink href="/sign-in">Sign in</TextLink>
        </>
      }
    >
      <SignUpForm />
    </AuthCard>
  );
}
