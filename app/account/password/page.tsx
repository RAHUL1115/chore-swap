import type { Metadata } from "next";
import { AuthCard, TextLink } from "@/components/auth/auth-card";
import { ChangePasswordForm } from "@/components/account/change-password-form";
import { HOUSEHOLDS_PATH } from "@/lib/auth/routes";

export const metadata: Metadata = { title: "Change password · Chore Swap" };

/** Change your own password. The proxy sends signed-out visitors to sign-in. */
export default function ChangePasswordPage() {
  return (
    <AuthCard
      title="Change password"
      intro="Choose a new password for your Account. You stay signed in here."
      footer={<TextLink href={HOUSEHOLDS_PATH}>Back to your Households</TextLink>}
    >
      <ChangePasswordForm />
    </AuthCard>
  );
}
