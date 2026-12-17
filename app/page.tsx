import Link from "next/link";
import { Logo } from "@/components/ui/logo";
import { button } from "@/components/ui/styles";

/** Signed-out landing page. Signed-in people are sent on to their Household by the proxy. */
export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-narrow flex-col justify-center gap-6 px-4 py-7 md:px-8">
      <Logo />
      <h1 className="text-2xl font-bold md:text-3xl">Share household chores fairly, and swap them when plans change.</h1>
      <p className="text-muted">Create an Account to get your own Demo household with sample chores to try.</p>
      <div className="flex flex-wrap gap-3">
        <Link href="/sign-up" className={button.primary}>
          Create an Account
        </Link>
        <Link href="/sign-in" className={button.secondary}>
          Sign in
        </Link>
      </div>
    </main>
  );
}
