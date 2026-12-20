import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getHouseholdPro } from "@/lib/pro/server";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import { ActingMemberProvider, type HouseholdMember } from "@/components/household/acting-member";
import type { DemoSlot } from "@/lib/household/acting-member";
import { AppHeader } from "@/components/household/app-header";
import { DemoResetProvider } from "@/components/household/demo-reset";
import { TourProvider } from "@/components/tour/tour-provider";
import { LiveUpdatesProvider } from "@/components/household/live-updates";
import { InvitesProvider } from "@/components/household/invites";
import { RequestsProvider } from "@/components/requests/requests-provider";
import { Logo } from "@/components/ui/logo";
import { ToastProvider } from "@/components/ui/toast";

/**
 * The app frame for one Household: header, Demo label, "Viewing as". The
 * Household comes from the URL; row-level security decides whether the person
 * may see it, and anything they can't see is a 404.
 */
export default function HouseholdLayout({ children, params }: LayoutProps<"/h/[householdId]">) {
  return (
    <div className="flex min-h-dvh flex-col">
      <Suspense fallback={<FrameFallback />}>
        <HouseholdFrame params={params}>{children}</HouseholdFrame>
      </Suspense>
    </div>
  );
}

async function HouseholdFrame({
  params,
  children,
}: {
  params: LayoutProps<"/h/[householdId]">["params"];
  children: React.ReactNode;
}) {
  const { householdId } = await params;
  const supabase = await createClient();

  const { data: auth } = await supabase.auth.getClaims();
  const accountId = auth?.claims?.sub;
  if (!accountId) redirect(SIGN_IN_PATH);

  const [{ data: household }, { data: memberRows }, pro] = await Promise.all([
    supabase.from("households").select("id, name, is_demo, time_zone, archived_at").eq("id", householdId).maybeSingle(),
    supabase
      .from("members")
      .select("id, display_name, colour, account_id, demo_slot, left_at")
      .eq("household_id", householdId)
      .order("created_at")
      .order("colour"),
    getHouseholdPro(supabase, householdId),
  ]);
  if (!household) notFound();

  const members: HouseholdMember[] = (memberRows ?? []).map((m) => ({
    id: m.id,
    displayName: m.display_name,
    colour: m.colour,
    accountId: m.account_id,
    demoSlot: m.demo_slot as DemoSlot | null,
    former: m.left_at !== null,
  }));

  return (
    <ActingMemberProvider
      household={{
        id: household.id,
        name: household.name,
        isDemo: household.is_demo,
        timeZone: household.time_zone,
        archivedAt: household.archived_at,
        pro: pro.pro,
      }}
      members={members}
      accountId={accountId}
    >
      <LiveUpdatesProvider householdId={household.id}>
        <RequestsProvider>
          <ToastProvider>
            <DemoResetProvider>
              <TourProvider>
                <InvitesProvider>
                  <AppHeader />
                  {children}
                </InvitesProvider>
              </TourProvider>
            </DemoResetProvider>
          </ToastProvider>
        </RequestsProvider>
      </LiveUpdatesProvider>
    </ActingMemberProvider>
  );
}

function FrameFallback() {
  return (
    <>
      <header className="flex h-15 items-center bg-surface pl-4 shadow-edge-b md:h-18 md:px-[max(32px,calc((100%-1280px)/2))]">
        <Logo wordmarkClassName="max-md:sr-only" />
      </header>
      <p role="status" className="p-8 text-center text-muted">
        Loading your Household…
      </p>
    </>
  );
}
