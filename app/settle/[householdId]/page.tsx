import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import { AccountMenu } from "@/components/account/account-menu";
import { FormerMoneyScreen } from "@/components/money/former-money-screen";
import { Logo } from "@/components/ui/logo";
import { ToastProvider } from "@/components/ui/toast";

export const metadata: Metadata = { title: "Settle up · Chore Swap" };

/**
 * /settle/<householdId>: a Former Member's limited view of what's still open
 * in a Household they left (ADR 0002). Outside the Household frame: they
 * aren't a Member, and row-level security shows them only their open items.
 */
export default function SettlePage({ params }: PageProps<"/settle/[householdId]">) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-15 items-center gap-3 bg-surface pr-2 pl-4 shadow-edge-b md:h-18 md:px-[max(32px,calc((100%-1280px)/2))]">
        <div className="flex-1">
          <Logo />
        </div>
        <AccountMenu />
      </header>
      <Suspense
        fallback={
          <p role="status" className="px-4 pt-6 text-muted md:px-8">
            Loading what&apos;s still open…
          </p>
        }
      >
        <Settle params={params} />
      </Suspense>
    </div>
  );
}

async function Settle({ params }: { params: PageProps<"/settle/[householdId]">["params"] }) {
  const { householdId } = await params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const accountId = auth?.claims?.sub;
  if (!accountId) redirect(SIGN_IN_PATH);
  return (
    <ToastProvider>
      <FormerMoneyScreen householdId={householdId} accountId={accountId} />
    </ToastProvider>
  );
}
