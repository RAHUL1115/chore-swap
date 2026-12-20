"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { useActingMember } from "@/components/household/acting-member";
import { FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";
import { amountInput, formatMoney, parseAmount } from "@/lib/money";
import { PRO_PRICE, PRO_PRICE_LABEL } from "@/lib/pro/offer";
import {
  confirmOutcome,
  orderStatusText,
  purchaseActionError,
  splitDraft,
  type PurchaseOrder,
  type PurchasePreview,
  type PurchaseStatus,
  type StatusTone,
} from "@/lib/pro/purchase";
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
 * Buying Household Pro (stories 5–9): the split preview for every current
 * Member, the Payer's edits and confirmation, and the purchase status and
 * history every Member sees. The database owns the order and rechecks
 * everything; the payment step itself arrives with the checkout ticket.
 */
export function ProPurchase({ status, householdName }: { status: PurchaseStatus; householdName: string }) {
  const { members, member } = useActingMember();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const named = members.map((m) => ({ id: m.id, name: m.id === member?.id ? "You" : m.displayName }));
  const past = status.history.filter((o) => o.id !== status.order?.id);
  const ownStale =
    status.order?.status === "initiated" && status.order.purchaserId === member?.id && !status.order.rosterCurrent;

  return (
    <div className="flex flex-col gap-4">
      {status.order && <OrderCard order={status.order} members={named} viewerId={member?.id ?? null} />}

      {status.order === null || ownStale
        ? status.preview &&
          member && <SplitForm key={status.preview.rosterVersion} initial={status.preview} householdName={householdName} />
        : null}

      <div>
        <button type="button" className={button.secondary} disabled={refreshing} onClick={() => startRefresh(() => router.refresh())}>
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
}: {
  order: PurchaseOrder;
  members: { id: string; name: string }[];
  viewerId: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = orderStatusText(order, members, viewerId);
  const canCancel = order.status === "initiated" && order.purchaserId === viewerId;

  async function cancel() {
    if (!viewerId) return;
    setBusy(true);
    setError(null);
    const { error: rpcError } = await createClient().rpc("cancel_pro_order", { p_actor: viewerId, p_order: order.id });
    setBusy(false);
    if (rpcError) setError(purchaseActionError(rpcError));
    else router.refresh();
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
      {order.status === "initiated" && order.rosterCurrent && (
        <p className="text-sm">The simulated payment step opens here once checkout is switched on.</p>
      )}
      {error && <FormAlert>{error}</FormAlert>}
      {canCancel && (
        <div>
          <button type="button" className={button.secondary} disabled={busy} onClick={cancel}>
            Cancel purchase
          </button>
        </div>
      )}
    </div>
  );
}

function SplitForm({ initial, householdName }: { initial: PurchasePreview; householdName: string }) {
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
  const amounts = Object.fromEntries(memberIds.map((id) => [id, parseAmount(texts[id] ?? "", CODE, { allowZero: true }) ?? 0]));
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
    if (!member || !draft.ok) return;
    if (!agreed) {
      setError("Confirm that everyone in the Household agreed to this split.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const { data, error: rpcError } = await createClient().rpc("confirm_pro_purchase", {
      p_actor: member.id,
      p_roster_version: preview.rosterVersion,
      p_split: draft.split,
      p_participants: draft.participants,
      // null for an equal split (the generated type misses that the argument is nullable).
      p_amounts: draft.amounts as number[],
      p_household_agreed: true,
    });
    setBusy(false);
    if (rpcError) {
      setError(purchaseActionError(rpcError));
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
    if (outcome.kind === "existing") setNotice("A purchase is already under way for this Household.");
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
        You&apos;ll pay {PRO_PRICE_LABEL} and become the Payer of one Shared expense for it, split as below, once the payment
        is verified. Other Members are never charged; they repay you the usual way.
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
        {draft.ok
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
        Checkout is simulated: no real money moves. Only one purchase can be under way per Household.
      </p>

      {error && <FormAlert>{error}</FormAlert>}
      <div>
        <button type="submit" className={button.primary} disabled={busy || !draft.ok}>
          {busy ? "Confirming…" : "Confirm the split"}
        </button>
      </div>
    </form>
  );
}
