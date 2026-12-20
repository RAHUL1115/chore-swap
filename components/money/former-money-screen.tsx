"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { HOUSEHOLDS_PATH } from "@/lib/auth/routes";
import { Field } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import { amountInput, expenseActionError, formatMoney, parseAmount } from "@/lib/money";
import type { ExpenseView } from "@/lib/money/load";
import { reductionPreview } from "@/lib/rules";
import { Balances, Expenses, ReversePanel } from "./money-screen";
import { RepaymentPanel, Repayments } from "./settle-up";
import { SimplifiedRepayments } from "./simplify";
import { useFormerMoney } from "./use-former-money";

/**
 * A Former Member's limited view of a Household they left (ADR 0002): only
 * their open items with each counterparty, and only the actions that settle
 * them: repay, confirm or reject a repayment, answer or close a Dispute, and,
 * for their own expenses, lower open Shares or reverse. It ends once
 * everything between them is settled.
 */
export function FormerMoneyScreen({ householdId, accountId }: { householdId: string; accountId: string }) {
  const { status, value, refetch } = useFormerMoney(householdId, accountId);
  const { show: showToast } = useToast();
  const [repaying, setRepaying] = useState<{ recipientId: string; recipientName: string; suggested: number } | null>(null);
  const [reversing, setReversing] = useState<ExpenseView | null>(null);
  const [reducing, setReducing] = useState<ExpenseView | null>(null);

  const ready = value !== null && value !== "settled" ? value : null;
  const names = useMemo(() => {
    if (!ready) return new Map<string, { displayName: string; colour: string }>();
    return new Map([ready.household.member, ...ready.household.counterparties].map((m) => [m.id, m]));
  }, [ready]);
  const name = (id: string) => names.get(id)?.displayName ?? "Someone";
  const me = ready?.household.member.id ?? null;

  return (
    <main id="main" className="mx-auto flex w-full max-w-[864px] flex-1 flex-col gap-8 px-4 pt-[18px] pb-12 md:px-8 md:pt-8">
      {status === "loading" ? (
        <p role="status" className="text-muted">
          Loading what&apos;s still open…
        </p>
      ) : value === "settled" ? (
        <div className="flex flex-col items-start gap-3">
          <h1 className="text-2xl font-bold">All settled</h1>
          <p className="text-muted">
            Nothing is open between you and anyone in this Household any more, so there&apos;s nothing left to see here.
          </p>
          <Link href={HOUSEHOLDS_PATH} className={button.primary}>
            Go to your Households
          </Link>
        </div>
      ) : !ready ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-muted">Couldn&apos;t load what&apos;s still open.</p>
          <button type="button" className={button.ghost} onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-bold [overflow-wrap:anywhere]">Settle up: {ready.household.name}</h1>
            <p className="text-muted">
              You&apos;re no longer a Member{ready.household.archived ? " and it's archived" : ""}, but what&apos;s open between
              you and {ready.household.counterparties.map((c) => c.displayName).join(", ")} stays until it&apos;s settled. Only
              the two of you see it here. This page goes away once everything is settled.
            </p>
          </div>
          {status === "error" && (
            <p role="status" className="text-sm text-danger">
              Couldn&apos;t refresh. What you see may be out of date.
            </p>
          )}
          <Balances
            data={ready.data}
            me={me}
            name={name}
            onRepay={(recipientId, suggested) => setRepaying({ recipientId, recipientName: name(recipientId), suggested })}
          />
          <SimplifiedRepayments data={ready.data} me={me} memberOrder={[]} name={name} archived onChanged={() => void refetch()} />
          <Repayments data={ready.data} me={me} name={name} onChanged={() => void refetch()} />
          <Expenses
            title="What it's made of"
            data={ready.data}
            me={me}
            name={name}
            colourOf={(id) => names.get(id)?.colour ?? "m0"}
            editLabel="Lower Shares"
            canOpenDispute={false}
            onEdit={setReducing}
            onReverse={setReversing}
            onChanged={() => void refetch()}
          />
          <RepaymentPanel
            target={repaying}
            actorId={ready.household.member.id}
            currency={ready.data.currency}
            onClose={() => setRepaying(null)}
            onRecorded={() => {
              const to = repaying?.recipientName ?? "them";
              setRepaying(null);
              showToast({ text: `Repayment recorded. It counts once ${to} confirms it.` });
              void refetch();
            }}
          />
          <ReversePanel
            expense={reversing}
            actorId={ready.household.member.id}
            onClose={() => setReversing(null)}
            onReversed={() => {
              setReversing(null);
              showToast({ text: "Expense reversed. It no longer counts in anyone's balance." });
              void refetch();
            }}
          />
          <ReducePanel
            expense={reducing}
            actorId={ready.household.member.id}
            open={new Set(ready.household.counterparties.map((c) => c.id))}
            name={name}
            onClose={() => setReducing(null)}
            onReduced={() => {
              setReducing(null);
              showToast({ text: "Shares lowered. Everyone whose Share went down has been told." });
              void refetch();
            }}
          />
        </>
      )}
    </main>
  );
}

/** A departed Payer lowers Shares of their expense: never raising one or changing their own. */
function ReducePanel({
  expense,
  actorId,
  open,
  name,
  onClose,
  onReduced,
}: {
  expense: ExpenseView | null;
  actorId: string;
  /** Counterparties still open with the Payer: only their Shares can go down. */
  open: ReadonlySet<string>;
  name: (id: string) => string;
  onClose: () => void;
  onReduced: () => void;
}) {
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [shownFor, setShownFor] = useState<ExpenseView | null>(null);
  if (expense !== shownFor) {
    setShownFor(expense);
    setAmounts(expense ? Object.fromEntries(expense.shares.map((s) => [s.memberId, amountInput(s.amount, expense.currency)])) : {});
    setReason("");
    setError(undefined);
  }
  const editable = expense?.shares.filter((s) => s.memberId !== actorId && open.has(s.memberId)) ?? [];

  async function save() {
    if (!expense) return;
    const changes: Record<string, number> = {};
    for (const s of editable) {
      const amount = parseAmount(amounts[s.memberId] ?? "", expense.currency, { allowZero: true });
      if (amount === null) {
        setError(`Enter ${name(s.memberId)}'s Share as an amount, like 50 or 0.`);
        return;
      }
      changes[s.memberId] = amount;
    }
    const preview = reductionPreview(expense.shares, changes, actorId, open);
    if (!preview.ok) {
      setError(
        preview.reason === "unchanged"
          ? "Lower at least one Share."
          : preview.reason === "raised"
            ? `${name(preview.memberId)}'s Share can only go down.`
            : expenseActionError({ message: "not_a_reduction" }),
      );
      return;
    }
    if (!reason.trim()) {
      setError("Say why you're lowering it.");
      return;
    }
    setBusy(true);
    const { error: failed } = await createClient().rpc("reduce_expense", {
      p_actor: actorId,
      p_expense: expense.id,
      p_version: expense.version,
      // Only the lowered Shares: everyone else keeps theirs, including Shares this view can't read.
      p_participants: preview.lowered,
      p_amounts: preview.lowered.map((id) => changes[id]),
      p_reason: reason,
    });
    setBusy(false);
    if (failed) {
      setError(expenseActionError(failed));
      return;
    }
    onReduced();
  }

  return (
    <Panel
      open={expense !== null}
      title={expense ? `Lower Shares of ${expense.description}` : "Lower Shares"}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={button.primary} onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Lower Shares"}
          </button>
        </>
      }
    >
      {expense && (
        <div className="flex flex-col gap-4">
          <p>
            Now that you&apos;ve left, you can only lower what others owe you for this, never raise it or move it to someone
            else. The total becomes the new sum. Your own Share stays {formatMoney(expense.shares.find((s) => s.memberId === actorId)?.amount ?? 0, expense.currency)}.
          </p>
          {editable.map((s) => (
            <Field
              key={s.memberId}
              id={`reduce-${s.memberId}`}
              label={`${name(s.memberId)}'s Share`}
              inputMode="decimal"
              autoComplete="off"
              hint={`Now ${formatMoney(s.amount, expense.currency)}.`}
              value={amounts[s.memberId] ?? ""}
              onChange={(e) => setAmounts((a) => ({ ...a, [s.memberId]: e.target.value }))}
            />
          ))}
          <Field
            id="reduce-reason"
            label="Why"
            maxLength={200}
            autoComplete="off"
            placeholder="They were away that week"
            hint="They'll be told, and it's kept in the Activity log."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            error={error}
          />
        </div>
      )}
    </Panel>
  );
}
