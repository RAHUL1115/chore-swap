import Link from "next/link";
import { HOUSEHOLDS_PATH } from "@/lib/auth/routes";
import { Logo } from "@/components/ui/logo";
import { button } from "@/components/ui/styles";

/**
 * A Household the person can't see: it doesn't exist, or they are not (or no
 * longer) a Member, e.g. an open tab after they left or were removed.
 */
export default function HouseholdNotFound() {
  return (
    <main id="main" className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 text-center">
      <Logo />
      <div className="flex max-w-[440px] flex-col gap-2">
        <h1 className="text-2xl font-bold">This Household isn&apos;t available</h1>
        <p className="text-muted">
          It doesn&apos;t exist, or you&apos;re not a Member of it any more. A Member can invite you back. Anything you still need to settle there is on your Households page.
        </p>
      </div>
      <Link href={HOUSEHOLDS_PATH} className={button.primary}>
        Go to your Households
      </Link>
    </main>
  );
}
