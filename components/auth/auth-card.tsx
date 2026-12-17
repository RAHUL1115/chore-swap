import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui/logo";

/** The centred card the sign-in and sign-up forms sit in. */
export function AuthCard({
  title,
  intro,
  children,
  footer,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <Link href="/" className="rounded-sm">
        <Logo />
      </Link>
      <div className="w-full max-w-[440px] rounded-xl bg-surface p-6 shadow-card md:p-8">
        <h1 className="text-2xl font-bold">{title}</h1>
        {intro && <p className="mt-2 text-muted">{intro}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <p className="text-center text-muted">{footer}</p>}
    </main>
  );
}

/** A text link in the primary colour, with a 44px-tall hit area. */
export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
    >
      {children}
    </Link>
  );
}

/** For a form used on the Invite page: the email is fixed, and what happens once signed in is up to the page. */
export interface AuthFormProps {
  inviteEmail?: string;
  /** Replaces opening the Demo household. The form stays busy until it settles. */
  onSignedIn?: () => Promise<void>;
}
