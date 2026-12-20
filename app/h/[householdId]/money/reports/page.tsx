import type { Metadata } from "next";
import { Suspense } from "react";
import { SpendingReportScreen } from "@/components/money/spending-report";
import { createClient } from "@/lib/supabase/server";
import { getHouseholdPro } from "@/lib/pro/server";
import { countProEvent } from "@/lib/pro/events-server";

export const metadata: Metadata = { title: "Spending reports · Chore Swap" };

export default function SpendingReportsPage({ params }: PageProps<"/h/[householdId]/money/reports">) {
  return (
    <>
      <SpendingReportScreen />
      <Suspense fallback={null}>
        <CountReportView params={params} />
      </Suspense>
    </>
  );
}

/** Counts the view for rollout monitoring when a Household with Pro opens its reports (aggregate only). Renders nothing. */
async function CountReportView({ params }: { params: PageProps<"/h/[householdId]/money/reports">["params"] }) {
  const { householdId } = await params;
  const pro = await getHouseholdPro(await createClient(), householdId);
  if (pro.pro) countProEvent("report_view", { demo: pro.checkout === "demo" });
  return null;
}
