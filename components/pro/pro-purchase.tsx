"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { refreshCheckoutAction, startCheckoutAction } from "@/app/h/[householdId]/pro/actions";
import { useActingMember } from "@/components/household/acting-member";
import { FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";
import { amountInput, formatMoney, parseAmount } from "@/lib/money";
import { PRO_PRICE, PRO_PRICE_LABEL } from "@/lib/pro/offer";
import {
  beginOutcomeText,
  canConfirmSplit,
  confirmOutcome,
  orderStatusText,
  purchaseActionError,
  splitDraft,
  type PurchaseOrder,
  type PurchasePreview,
  type PurchaseStatus,
  type StatusTone,
} from "@/lib/pro/purchase";
import { demoPracticeError } from "@/lib/pro/demo-practice";
import { createClient } from "@/lib/supabase/client";

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const CODE = PRO_PRICE.currency;

const TONE_CLASS: Record<StatusTone, string> = {
  pending: "bg-primary-tint",
  done: "bg-primary-tint",
  problem: "bg-danger-tint",
  neutral: "bg-subtle",
};

/**
 * Buying Household Pro (stories 5–10): the split preview for every current
 * Member, the Payer's edits and confirmation, the simulated checkout (start,
 * resume after closing the browser, verification on return and on refresh),
 * the purchaser's review after a departure or archive, and the purchase status
 * and history every Member sees. The server and database own every step and
 * recheck everything (S5-T3, S5-T4).
 */
export function ProPurchase({
  status,
  householdId,
  householdName,
  newCheckout,
}: {
  status: PurchaseStatus;
  householdId: string;
  householdName: string;
  /** The server's "new checkout" switch: off, nothing can be confirmed or sent. */
  newCheckout: boolean;
}) {
  const { members, member } = useActingMember();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const refresh = () =>
    startRefresh(async () => {
      await refreshCheckoutAction({ householdId });
      router.refresh();
    });
  // Coming back from checkout, or reopening the page later: check the payment once.
  const checked = useRef(false);
  const open = status.order?.status === "pending" || status.order?.status === "verified";
  useEffect(() => {
    if (!open || checked.current) return;
    checked.current = true;
    startRefresh(async () => {
      await refreshCheckoutAction({ householdId });
      router.refresh();
    });
  }, [open, householdId, router]);
  const named = members.map((m) => ({ id: m.id, name: m.id === member?.id ? "You" : m.displayName }));
  const past = status.history.filter((o) => o.id !== status.order?.id);

  return (
    <div className="flex flex-col gap-4">
      {status.order && (
        <OrderCard order={status.order} members={named} viewerId={member?.id ?? null} newCheckout={newCheckout} />
      )}

      {canConfirmSplit(status, newCheckout) && status.preview && member && (
        <SplitForm key={status.preview.rosterVersion} initial={status.preview} householdName={householdName} />
      )}

      <div>
        <button type="button" className={button.secondary} disabled={refreshing} onClick={refresh}>
          {refreshing ? "Refreshing…" : "Refresh status"}
        </button>
      </div>

      {past.length > 0 && (
        <section aria-labelledby="pro-history" className="flex flex-col gap-2">
          <h3 id="pro-history" className="font-bold">
            Earlier purchases
          </h3>
          <ul className="divide-y divide-line rounded-lg bg-surface text-sm inset-shadow-ring">
            {past.map((o) => {
              const text = orderStatusText(o, named, member?.id ?? null);
              return (
                <li key={o.id} className="flex flex-col gap-0.5 px-4 py-3">
                  <span className="font-semibold">
                    {text.title} · {formatMoney(o.amount, o.currency)}
                  </span>
                  <span className="text-muted">
                    {dateFormat.format(new Date(o.createdAt))} · {text.detail}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function OrderCard({
  order,
  members,
  viewerId,
  newCheckout,
}: {
  order: PurchaseOrder;
  members: { id: string; name: string }[];
  viewerId: string | null;
  newCheckout: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const text = orderStatusText(order, members, viewerId);
  const mine = order.purchaserId === viewerId;
  const canCancel = order.status === "initiated" && mine;
  const canPay = mine && ((order.status === "initiated" && !order.replaceable) || order.status === "pending");

  async function cancel() {
    if (!viewerId) return;
    setBusy(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("cancel_pro_order", { p_actor: viewerId, p_order: order.id });
    setBusy(false);
    if (rpcError) setError(purchaseActionError(rpcError));
    else router.refresh();
  }

  async function pay() {
    if (!viewerId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const outcome = await startCheckoutAction({ actorId: viewerId, orderId: order.id });
    if (outcome.kind === "redirect") {
      // The gateway's own page (its origin was checked on the server).
      window.location.assign(outcome.url);
      return;
    }
    setBusy(false);
    if (outcome.kind === "error") setError(beginOutcomeText(outcome));
    else setNotice(beginOutcomeText(outcome));
    router.refresh();
  }

  return (
    <div className={`flex flex-col gap-3 rounded-lg p-4 ${TONE_CLASS[text.tone]}`}>
      <div role="status">
        <p className="font-bold">{text.title}</p>
        <p className="text-sm">{text.detail}</p>
      </div>
      <ul className="text-sm">
        {order.shares.map((s) => (
          <li key={s.memberId} className="flex justify-between gap-3 tabular-nums">
            <span>{members.find((m) => m.id === s.memberId)?.name ?? "Former Member"}</span>
            <span>{formatMoney(s.amount, order.currency)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        Confirmed {dateFormat.format(new Date(order.createdAt))} · Reference {order.reference}
      </p>
      {canPay && !newCheckout && order.status === "initiated" && (
        <p className="text-sm">Simulated checkout isn&apos;t switched on yet, so nothing can be paid for now.</p>
      )}
      {notice && (
        <p role="status" className="rounded-md bg-lavender px-4 py-3 text-sm font-semibold">
          {notice}
        </p>
      )}
      {error && <FormAlert>{error}</FormAlert>}
      {order.status === "review_required" && order.reviewResolvable && mine && <ReviewForm order={order} />}
      {(canCancel || (canPay && newCheckout)) && (
        <div className="flex flex-wrap gap-2">
          {canPay && newCheckout && (
            <button type="button" className={button.primary} disabled={busy} onClick={pay}>
              {busy ? "Opening checkout…" : order.status === "pending" ? "Continue checkout" : `Pay ${PRO_PRICE_LABEL} (simulated)`}
            </button>
          )}
          {canCancel && (
            <button type="button" className={button.secondary} disabled={busy} onClick={cancel}>
              Cancel purchase
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The purchaser finishes a verified payment held after a departure, rejoin or
 * archive: keep the confirmed split if it still works, or confirm exact Shares
 * among the Members the database says may share the cost now (in the split,
 * still here, and Members since before it was agreed: not someone who left
 * and rejoined). The database checks it all again.
 */
function ReviewForm({ order }: { order: PurchaseOrder }) {
  const { members, member } = useActingMember();
  const router = useRouter();
  const current = order.shares.filter((s) => order.reviewParticipants.includes(s.memberId));
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(current.map((s) => [s.memberId, amountInput(s.amount, CODE)])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keepable = order.reviewKeepable;
  const amounts = current.map((s) => parseAmount(texts[s.memberId] ?? "", CODE, { allowZero: true }) ?? -1);
  const total = amounts.reduce((sum, a) => sum + Math.max(a, 0), 0);
  const nameOf = (id: string) => (id === member?.id ? "You" : (members.find((m) => m.id === id)?.displayName ?? "A Member"));

  async function resolve(keep: boolean) {
    if (!member) return;
    setBusy(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc(
      "resolve_pro_review",
      keep
        ? { p_actor: member.id, p_order: order.id }
        : { p_actor: member.id, p_order: order.id, p_split: "exact", p_participants: current.map((s) => s.memberId), p_amounts: amounts },
    );
    setBusy(false);
    if (rpcError) setError(purchaseActionError(rpcError));
    else router.refresh();
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-surface p-4 inset-shadow-ring">
      <p className="text-sm font-semibold">Who shares the {PRO_PRICE_LABEL} now?</p>
      {keepable ? (
        <div>
          <button type="button" className={button.primary} disabled={busy} onClick={() => resolve(true)}>
            Keep the confirmed split
          </button>
        </div>
      ) : (
        <p className="text-sm">
          Someone with a Share in the confirmed split has left or rejoined since, so it can&apos;t be kept. Agree with everyone below
          who covers their part, then confirm the new Shares.
        </p>
      )}
      <ul aria-label="Revised Shares" className="divide-y divide-line rounded-lg inset-shadow-ring">
        {current.map((s) => (
          <li key={s.memberId} className="flex min-h-13 items-center gap-3 py-1.5 pr-2 pl-4">
            <label htmlFor={`pro-review-${s.memberId}`} className="flex-1 font-semibold">
              {nameOf(s.memberId)}
            </label>
            <input
              id={`pro-review-${s.memberId}`}
              inputMode="decimal"
              autoComplete="off"
              value={texts[s.memberId] ?? ""}
              onChange={(e) => setTexts((t) => ({ ...t, [s.memberId]: e.target.value }))}
              className="block min-h-11 w-32 rounded-sm border border-line-strong bg-surface px-3 text-right tabular-nums"
            />
          </li>
        ))}
      </ul>
      <p role="status" className="text-sm text-muted">
        {total === order.amount ? `Total ${PRO_PRICE_LABEL}.` : `The Shares add up to ${formatMoney(total, CODE)}; they must add up to ${PRO_PRICE_LABEL}.`}
      </p>
      {error && <FormAlert>{error}</FormAlert>}
      <div>
        <button
          type="button"
          className={keepable ? button.secondary : button.primary}
          disabled={busy || total !== order.amount || amounts.some((a) => a < 0)}
          onClick={() => resolve(false)}
        >
          Confirm these Shares
        </button>
      </div>
    </div>
  );
}

/**
 * The split preview and confirmation. `practice` (the Demo household):
 * confirming starts a practice checkout instead (start_demo_checkout), which
 * never makes an order or contacts the payment service.
 */
export function SplitForm({
  initial,
  householdName,
  practice = false,
}: {
  initial: PurchasePreview;
  householdName: string;
  practice?: boolean;
}) {
  const { members, member } = useActingMember();
  const router = useRouter();
  const ids = { agreed: useId(), notice: useId() };
  const [preview, setPreview] = useState(initial);
  const [split, setSplit] = useState<"equal" | "exact">("equal");
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const memberIds = preview.shares.map((s) => s.memberId);
  const parsed = memberIds.map((id) => [id, parseAmount(texts[id] ?? "", CODE, { allowZero: true })] as const);
  // An exact Share that isn't an amount never counts as zero.
  const unreadable = split === "exact" && parsed.some(([, amount]) => amount === null);
  const amounts = Object.fromEntries(parsed.map(([id, amount]) => [id, amount ?? 0]));
  const draft = splitDraft({ split, amounts }, memberIds);
  const nameOf = (id: string) =>
    id === member?.id ? "You" : (members.find((m) => m.id === id)?.displayName ?? "A Member who has since left");

  function chooseSplit(next: "equal" | "exact") {
    if (next === "exact" && Object.keys(texts).length === 0) {
      setTexts(Object.fromEntries(preview.shares.map((s) => [s.memberId, amountInput(s.amount, CODE)])));
    }
    setSplit(next);
  }

  async function confirm() {
    if (!member || !draft.ok || unreadable) return;
    if (!agreed) {
      setError("Confirm that everyone in the Household agreed to this split.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const args = {
      p_actor: member.id,
      p_roster_version: preview.rosterVersion,
      p_split: draft.split,
      p_participants: draft.participants,
      // null for an equal split (the generated type misses that the argument is nullable).
      p_amounts: draft.amounts as number[],
      p_household_agreed: true,
    };
    const { data, error: rpcError } = practice
      ? await createClient().rpc("start_demo_checkout", args)
      : await createClient().rpc("confirm_pro_purchase", args);
    setBusy(false);
    if (rpcError) {
      setError(practice ? demoPracticeError(rpcError) : purchaseActionError(rpcError));
      return;
    }
    const outcome = confirmOutcome(data);
    if (outcome.kind === "roster_changed") {
      setPreview(outcome.preview);
      setSplit("equal");
      setTexts({});
      setAgreed(false);
      setNotice("The Household's Members changed. Here is the fresh split: check it with everyone and confirm again.");
      return;
    }
    if (outcome.kind === "existing") {
      setNotice(practice ? "A practice checkout is already open." : "A purchase is already under way for this Household.");
    }
    router.refresh();
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-lg bg-surface p-4 inset-shadow-ring"
      onSubmit={(e) => {
        e.preventDefault();
        void confirm();
      }}
    >
      <p className="text-sm">
        {practice
          ? `Practise upgrading: you'd pay ${PRO_PRICE_LABEL} and become the Payer of one Shared expense for it, split as below. In the Demo nothing is paid, no payment service is contacted, and Pro stays as it is.`
          : `You'll pay ${PRO_PRICE_LABEL} and become the Payer of one Shared expense for it, split as below, once the payment is verified. Other Members are never charged; they repay you the usual way.`}
      </p>
      {notice && (
        <p role="status" className="rounded-md bg-lavender px-4 py-3 text-sm font-semibold">
          {notice}
        </p>
      )}

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Split</legend>
        <div className="flex gap-2">
          {(["equal", "exact"] as const).map((s) => (
            <label
              key={s}
              className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-sm px-3 text-sm font-semibold inset-shadow-ring has-checked:bg-primary-tint has-checked:text-primary"
            >
              <input type="radio" name="pro-split" value={s} checked={split === s} onChange={() => chooseSplit(s)} className="sr-only" />
              {s === "equal" ? "Equally" : "Edit Shares"}
            </label>
          ))}
        </div>
      </fieldset>

      <ul aria-label="Shares" className="divide-y divide-line rounded-lg inset-shadow-ring">
        {preview.shares.map((s) => {
          const share = draft.ok ? draft.shares.find((x) => x.memberId === s.memberId) : undefined;
          return (
            <li key={s.memberId} className="flex min-h-13 items-center gap-3 py-1.5 pr-2 pl-4">
              <span className="flex-1 font-semibold">{nameOf(s.memberId)}</span>
              {split === "exact" ? (
                <div className="w-32">
                  <label htmlFor={`pro-share-${s.memberId}`} className="sr-only">
                    {nameOf(s.memberId)}&apos;s Share
                  </label>
                  <input
                    id={`pro-share-${s.memberId}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={texts[s.memberId] ?? ""}
                    onChange={(e) => setTexts((t) => ({ ...t, [s.memberId]: e.target.value }))}
                    className="block min-h-11 w-full rounded-sm border border-line-strong bg-surface px-3 text-right tabular-nums"
                  />
                </div>
              ) : (
                <span className="text-sm font-semibold tabular-nums">{formatMoney(share?.amount ?? s.amount, CODE)}</span>
              )}
            </li>
          );
        })}
      </ul>
      <p role="status" className="text-sm text-muted">
        {unreadable
          ? "Each Share must be an amount of zero or more."
          : draft.ok
          ? `Total ${PRO_PRICE_LABEL}. Every current Member is included, you too.`
          : draft.reason === "short"
            ? `${formatMoney(draft.difference ?? 0, CODE)} still to assign: the Shares must add up to ${PRO_PRICE_LABEL}.`
            : draft.reason === "over"
              ? `${formatMoney(draft.difference ?? 0, CODE)} too much: the Shares must add up to ${PRO_PRICE_LABEL}.`
              : null}
      </p>

      <label htmlFor={ids.agreed} className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
        <input
          id={ids.agreed}
          type="checkbox"
          className="mt-0.5 size-5 accent-primary"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          aria-describedby={ids.notice}
        />
        <span>Everyone in {householdName} agreed to this split.</span>
      </label>
      <p id={ids.notice} className="text-sm text-muted">
        {practice
          ? "This is practice: the next step lets you choose whether the payment succeeds, is cancelled or fails."
          : "Checkout is simulated: no real money moves. Only one purchase can be under way per Household."}
      </p>

      {error && <FormAlert>{error}</FormAlert>}
      <div>
        <button type="submit" className={button.primary} disabled={busy || !draft.ok || unreadable}>
          {busy ? "Confirming…" : practice ? "Confirm and practise checkout" : "Confirm the split"}
        </button>
      </div>
    </form>
  );
}
