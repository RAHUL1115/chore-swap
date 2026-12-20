import { Icon } from "@/components/ui/icons";
import { DemoCheckout } from "@/components/pro/demo-checkout";
import { ProPurchase } from "@/components/pro/pro-purchase";
import type { DemoCheckoutStatus } from "@/lib/pro/demo-practice";
import type { PurchaseStatus } from "@/lib/pro/purchase";
import { checkoutNotice, PLAN_COMPARISON, PRO_PRICE_LABEL, PRO_TERMS, type HouseholdPro } from "@/lib/pro/offer";

const grantedFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" });

/**
 * The Household Pro offer (stories 1, 2 and 4): Free beside Pro, the one-time
 * price and its terms, the eligible Household's name, the simulated payment,
 * and why checkout can or can't start. Everything comes from the server's
 * status. Below it, the purchase itself (S5-T3): the split preview and
 * confirmation, the simulated checkout (S5-T4), and the order status and
 * history every Member sees.
 */
export function ProOffer({
  householdId,
  householdName,
  currency,
  status,
  purchase,
  newCheckout,
  demo = null,
}: {
  householdId: string;
  householdName: string;
  currency: string;
  status: HouseholdPro;
  purchase: PurchaseStatus;
  /** The server's "new checkout" switch (lib/pro/checkout-switch.ts). */
  newCheckout: boolean;
  /** The Demo household's checkout practice (S5-T11); null in a real Household. */
  demo?: DemoCheckoutStatus | null;
}) {
  const notice = checkoutNotice(status.checkout, { householdName, currency, newCheckout });
  return (
    <main id="main" className="mx-auto w-full max-w-[864px] flex-1 px-4 pt-[18px] pb-28 md:px-8 md:pt-8 md:pb-12">
      <h1 className="text-2xl font-bold md:text-3xl">Household Pro</h1>
      <p className="text-muted">
        {status.pro && status.grantedAt
          ? `${householdName} has had Household Pro since ${grantedFormat.format(new Date(status.grantedAt))}.`
          : status.pro
            ? `${householdName} can try every Pro feature.`
            : `Everything you use today stays free. Pro adds more for the whole Household, for ${PRO_PRICE_LABEL} once.`}
      </p>

      <div className="mt-6 flex flex-col gap-8">
        <section aria-labelledby="pro-compare" className="flex flex-col gap-3">
          <h2 id="pro-compare" className="text-lg font-bold">
            Free and Pro
          </h2>
          <table className="w-full border-collapse overflow-hidden rounded-lg bg-surface text-sm inset-shadow-ring">
            <thead>
              <tr className="bg-subtle text-left">
                <th scope="col" className="p-3 font-semibold">
                  Feature
                </th>
                <th scope="col" className="w-20 p-3 text-center font-semibold">
                  Free
                </th>
                <th scope="col" className="w-20 p-3 text-center font-semibold">
                  Pro
                </th>
              </tr>
            </thead>
            <tbody>
              {PLAN_COMPARISON.map((row) => (
                <tr key={row.feature} className="border-t border-line">
                  <th scope="row" className="p-3 text-left font-normal">
                    {row.feature}
                  </th>
                  <Included included={row.free} />
                  <Included included={row.pro} />
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="pro-terms" className="flex flex-col gap-3">
          <h2 id="pro-terms" className="text-lg font-bold">
            {PRO_PRICE_LABEL}, once
          </h2>
          <ul className="flex list-disc flex-col gap-1.5 pl-5">
            {PRO_TERMS.map((term) => (
              <li key={term}>{term}</li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="pro-checkout" className="flex flex-col gap-3">
          <h2 id="pro-checkout" className="text-lg font-bold">
            Upgrade {householdName}
          </h2>
          <p role="status" className={`rounded-lg p-4 ${notice.canCheckout ? "bg-primary-tint" : "bg-subtle"}`}>
            {notice.message}
          </p>
          {status.checkout === "demo" && demo ? (
            <DemoCheckout status={demo} householdId={householdId} householdName={householdName} />
          ) : (notice.canCheckout || purchase.order || purchase.history.length > 0) && (
            <ProPurchase status={purchase} householdId={householdId} householdName={householdName} newCheckout={newCheckout} />
          )}
        </section>
      </div>
    </main>
  );
}

function Included({ included }: { included: boolean }) {
  return (
    <td className="p-3 text-center">
      {included ? (
        <>
          <Icon name="check" className="inline text-primary" />
          <span className="sr-only">Included</span>
        </>
      ) : (
        <>
          <span aria-hidden="true" className="text-muted">
            –
          </span>
          <span className="sr-only">Not included</span>
        </>
      )}
    </td>
  );
}
