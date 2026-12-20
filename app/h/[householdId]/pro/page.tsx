import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getDemoCheckout, getHouseholdPro, getProPurchase } from "@/lib/pro/server";
import { ProOffer } from "@/components/pro/pro-offer";
import { isNewCheckoutEnabled } from "@/lib/pro/checkout-server";
import { countProEvent } from "@/lib/pro/events-server";

export const metadata: Metadata = { title: "Household Pro · Chore Swap" };

/** /h/<id>/pro: the Free/Pro comparison and whether this Household can upgrade. */
export default function HouseholdProPage({ params }: PageProps<"/h/[householdId]/pro">) {
  return (
    <Suspense
      fallback={
        <p role="status" className="px-4 pt-6 text-muted md:px-8">
          Loading Household Pro…
        </p>
      }
    >
      <Offer params={params} />
    </Suspense>
  );
}

async function Offer({ params }: { params: PageProps<"/h/[householdId]/pro">["params"] }) {
  const { householdId } = await params;
  const supabase = await createClient();
  const [{ data: household }, status, purchase] = await Promise.all([
    supabase.from("households").select("name, currency, is_demo").eq("id", householdId).maybeSingle(),
    getHouseholdPro(supabase, householdId),
    getProPurchase(supabase, householdId),
  ]);
  if (!household) notFound();
  countProEvent("offer_view", { demo: household.is_demo });
  // The Demo practises checkout in the database only: never the payment service.
  const demo = household.is_demo ? await getDemoCheckout(supabase, householdId) : null;
  return (
    <ProOffer
      householdId={householdId}
      householdName={household.name}
      currency={household.currency}
      status={status}
      purchase={purchase}
      newCheckout={isNewCheckoutEnabled()}
      demo={demo}
    />
  );
}
