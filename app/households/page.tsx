import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import { householdsView } from "@/lib/household/households";
import { AccountMenu } from "@/components/account/account-menu";
import { HouseholdCards } from "@/components/households/household-cards";
import { CreateDemo } from "@/components/households/create-demo";
import { CreateHousehold } from "@/components/households/create-household";
import { FormAlert } from "@/components/ui/field";
import { Logo } from "@/components/ui/logo";

export const metadata: Metadata = { title: "Households · Chore Swap" };

/** Every Household the signed-in person can see (row-level security decides which). */
export default function HouseholdsPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-15 items-center gap-3 bg-surface pr-2 pl-4 shadow-edge-b md:h-18 md:px-[max(32px,calc((100%-1280px)/2))]">
        <div className="flex-1">
          <Logo />
        </div>
        <AccountMenu />
      </header>
      <main id="main" className="mx-auto w-full max-w-narrow flex-1 px-4 pt-[18px] pb-12 md:px-8 md:pt-8">
        <h1 className="mb-5 text-[26px] leading-[34px] font-bold tracking-[-0.025em] md:mb-6 md:text-3xl md:leading-[38px]">
          Households
        </h1>
        <Suspense
          fallback={
            <p role="status" className="text-muted">
              Loading your Households…
            </p>
          }
        >
          <HouseholdList />
        </Suspense>
      </main>
    </div>
  );
}

async function HouseholdList() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const accountId = auth?.claims?.sub;
  if (!accountId) redirect(SIGN_IN_PATH);

  // `mine`: only the signed-in person's own Member record, for the Admin mark.
  const { data, error } = await supabase
    .from("households")
    .select("id, name, is_demo, members(count), mine:members(is_admin)")
    .eq("mine.account_id", accountId)
    .order("created_at");
  if (error || !data) {
    return <FormAlert>We couldn&apos;t load your Households. Check your connection and reload the page.</FormAlert>;
  }

  const view = householdsView(
    data.map((h) => ({ id: h.id, name: h.name, isDemo: h.is_demo, memberCount: h.members[0]?.count ?? 0,
      isAdmin: h.mine.some((m) => m.is_admin),
    })),
  );
  return (
    <div className="flex flex-col gap-6">
      {view.offerDemo && <CreateDemo />}
      <HouseholdCards cards={view.cards} />
      <CreateHousehold />
    </div>
  );
}
