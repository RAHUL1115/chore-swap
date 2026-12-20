"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { Avatar } from "@/components/ui/avatar";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { Section } from "@/components/ui/section";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/board/weeks";
import { categoryLabel, CURRENCIES, expenseActionError, formatMoney, isCurrency } from "@/lib/money";
import { EXPENSE_PAGE, type ExpenseView, type MoneyData, type ProposalView } from "@/lib/money/load";
import { memberNets, pairBalances, repayable, type PairBalance } from "@/lib/rules";
import { ExpenseForm, type SaveOutcome } from "./expense-form";
import { ExpenseDisputes, RepaymentPanel, Repayments } from "./settle-up";
import { SimplifiedRepayments } from "./simplify";
import { useMoneyData } from "./use-money-data";
import { UpgradePrompt } from "@/components/pro/upgrade-prompt";


/**
 * Money: the Household's Shared expenses and who owes whom. Every current
 * Member sees every expense, including ones from before they joined, but owes
 * only Shares they were given (or agreed to). Only the Payer corrects or
 * reverses an expense. A debtor records repayments, which count once the
 * recipient confirms them; a participant can dispute an expense, keeping it
 * out of balances until they say it's resolved.
 */
export function MoneyScreen() {
  const { household, members, member, dataVersion } = useActingMember();
  const [expenseLimit, setExpenseLimit] = useState(EXPENSE_PAGE);
  const { status, data, refetch } = useMoneyData(household.id, dataVersion, expenseLimit, Boolean(household.pro));
  // Archived: no new expenses, corrections or currency changes; reversals, repayments and Disputes carry on.
  const archived = Boolean(household.archivedAt);
  const { show: showToast } = useToast();
  const [form, setForm] = useState<{ editing: ExpenseView | null } | null>(null);
  const [reversing, setReversing] = useState<ExpenseView | null>(null);
  const [busyProposal, setBusyProposal] = useState<string | null>(null);
  const [repaying, setRepaying] = useState<{ recipientId: string; recipientName: string; suggested: number } | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const me = member?.id ?? null;

  const names = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const memberOrder = useMemo(() => members.map((m) => m.id), [members]);
  const name = (id: string) => names.get(id)?.displayName ?? "A former Member";
  const formMembers = useMemo(
    () => (data ? members.filter((m) => data.activeMemberIds.has(m.id)).map((m) => ({ id: m.id, displayName: m.displayName })) : []),
    [data, members],
  );

  function saved(outcome: SaveOutcome) {
    setForm(null);
    addButton.current?.focus();
    showToast({
      text:
        outcome.kind === "awaiting_consent"
          ? `Waiting for ${outcome.names.join(" and ") || "a later joiner"} to agree to their Share. Nothing changes until they do.`
          : outcome.kind === "unchanged"
            ? "Nothing changed."
            : outcome.kind === "edited"
              ? "Expense corrected."
              : "Expense added.",
    });
    void refetch();
  }

  async function answer(proposal: ProposalView, accept: boolean) {
    if (!me) return;
    setBusyProposal(proposal.id);
    const { data: result, error } = await createClient().rpc("respond_expense_proposal", {
      p_actor: me,
      p_proposal: proposal.id,
      p_accept: accept,
    });
    setBusyProposal(null);
    if (error) {
      showToast({ tone: "error", text: expenseActionError(error) });
      return;
    }
    const status = (result as { status: string }).status;
    showToast({
      tone: status === "stale" || status === "superseded" || status === "withdrawn" ? "error" : "info",
      text:
        status === "applied"
          ? `You now share ${proposal.description}.`
          : status === "waiting"
            ? "Thanks. Waiting for the others asked to agree."
            : status === "declined"
              ? `You declined to share ${proposal.description}.`
              : status === "stale"
                ? "The expense changed or someone left before this could apply, so nothing changed."
                : "This request was changed or withdrawn. Check the latest one.",
    });
    void refetch();
  }

  async function withdraw(proposal: ProposalView) {
    if (!me) return;
    setBusyProposal(proposal.id);
    const { error } = await createClient().rpc("withdraw_expense_proposal", { p_actor: me, p_proposal: proposal.id });
    setBusyProposal(null);
    showToast(error ? { tone: "error", text: expenseActionError(error) } : { text: "Request withdrawn." });
    void refetch();
  }

  return (
    <main id="main" className="mx-auto flex w-full max-w-[864px] flex-1 flex-col gap-8 px-4 pt-[18px] pb-28 md:px-8 md:pt-8 md:pb-12">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex-1 text-2xl font-bold">Money</h1>
        {household.pro && (
          <Link href={`/h/${household.id}/money/reports`} className={button.secondary}>
            Spending reports
          </Link>
        )}
        {me && data && !archived && (
          <button ref={addButton} type="button" className={button.primary} onClick={() => setForm({ editing: null })}>
            <Icon name="plus" />
            Add expense
          </button>
        )}
      </div>

      <UpgradePrompt id="money">Household Pro adds monthly and category reports, CSV export and simpler repayment suggestions.</UpgradePrompt>

      {status === "loading" ? (
        <p role="status" className="text-muted">
          Loading expenses…
        </p>
      ) : !data ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-muted">Couldn&apos;t load the expenses.</p>
          <button type="button" className={button.ghost} onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {status === "error" && (
            <p role="status" className="text-sm text-danger">
              Couldn&apos;t refresh. What you see may be out of date.
            </p>
          )}
          {archived && (
            <p role="status" className="rounded-lg bg-subtle p-4 text-sm">
              This Household is archived: new expenses, corrections and currency changes are paused. Reversals,
              repayments and Disputes carry on.
            </p>
          )}
          <Proposals data={data} me={me} name={name} busy={busyProposal} onAnswer={answer} onWithdraw={withdraw} />
          <Balances
            data={data}
            me={me}
            name={name}
            onRepay={(recipientId, suggested) => setRepaying({ recipientId, recipientName: name(recipientId), suggested })}
          />
          <SimplifiedRepayments
            data={data}
            me={me}
            memberOrder={memberOrder}
            name={name}
            archived={archived}
            onChanged={() => void refetch()}
          />
          <Repayments data={data} me={me} name={name} onChanged={() => void refetch()} />
          <Expenses
            data={data}
            me={me}
            name={name}
            colourOf={(id) => names.get(id)?.colour ?? "m0"}
            onEdit={archived ? undefined : (expense) => setForm({ editing: expense })}
            onReverse={setReversing}
            onChanged={() => void refetch()}
            onShowMore={data.moreExpenses ? () => setExpenseLimit((n) => n + EXPENSE_PAGE) : undefined}
          />
          {me && <Currency data={data} actorId={me} archived={archived} onChanged={() => void refetch()} />}
        </>
      )}

      {me && data && (
        <ExpenseForm
          open={form !== null}
          actorId={me}
          currency={data.currency}
          members={formMembers}
          editing={form?.editing ?? null}
          onClose={() => setForm(null)}
          onSaved={saved}
        />
      )}
      {me && data && (
        <RepaymentPanel
          target={repaying}
          actorId={me}
          currency={data.currency}
          onClose={() => setRepaying(null)}
          onRecorded={() => {
            const to = repaying?.recipientName ?? "them";
            setRepaying(null);
            showToast({ text: `Repayment recorded. It counts once ${to} confirms it.` });
            void refetch();
          }}
        />
      )}
      {me && (
        <ReversePanel
          expense={reversing}
          actorId={me}
          onClose={() => setReversing(null)}
          onReversed={() => {
            setReversing(null);
            showToast({ text: "Expense reversed. It no longer counts in anyone's balance." });
            void refetch();
          }}
        />
      )}
    </main>
  );
}


function Proposals({
  data,
  me,
  name,
  busy,
  onAnswer,
  onWithdraw,
}: {
  data: MoneyData;
  me: string | null;
  name: (id: string) => string;
  busy: string | null;
  onAnswer: (p: ProposalView, accept: boolean) => void;
  onWithdraw: (p: ProposalView) => void;
}) {
  const forMe = data.proposals.filter((p) => p.consents.some((c) => c.memberId === me && c.decision === null));
  const mine = data.proposals.filter((p) => p.payerId === me);
  if (forMe.length === 0 && mine.length === 0) return null;
  return (
    <Section title="Waiting for agreement">
      <ul className="flex flex-col gap-3">
        {forMe.map((p) => {
          const consent = p.consents.find((c) => c.memberId === me)!;
          return (
            <li key={p.id} className="flex flex-col gap-3 rounded-lg bg-primary-tint p-4">
              <p>
                <strong>{name(p.payerId)}</strong> asks you to share <strong>{p.description}</strong> (
                {shortDate(p.spentOn)}, before you joined): your Share would be{" "}
                <strong>{formatMoney(consent.amount, p.currency)}</strong> of {formatMoney(p.total, p.currency)}.
              </p>
              {p.reason && <p className="text-sm text-muted">Reason: {p.reason}</p>}
              <p className="text-sm text-muted">You owe nothing for it unless you agree.</p>
              <div className="flex gap-2 max-md:[&>*]:flex-1">
                <button type="button" className={button.primary} disabled={busy !== null} onClick={() => onAnswer(p, true)}>
                  Agree to my Share
                </button>
                <button type="button" className={button.secondary} disabled={busy !== null} onClick={() => onAnswer(p, false)}>
                  Decline
                </button>
              </div>
            </li>
          );
        })}
        {mine.map((p) => {
          const waiting = p.consents.filter((c) => c.decision === null).map((c) => name(c.memberId));
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-surface p-4 inset-shadow-ring">
              <p className="min-w-0 flex-1">
                <strong>{p.description}</strong> ({formatMoney(p.total, p.currency)}): waiting for {waiting.join(" and ")} to
                agree to their Share. Nothing changes until they do.
              </p>
              <button type="button" className={button.ghost} disabled={busy !== null} onClick={() => onWithdraw(p)}>
                Withdraw
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

export function Balances({
  data,
  me,
  name,
  onRepay,
}: {
  data: MoneyData;
  me: string | null;
  name: (id: string) => string;
  onRepay: (recipientId: string, suggested: number) => void;
}) {
  const balances = useMemo(() => pairBalances(data.ledger), [data.ledger]);
  const mine = balances.filter((b) => b.debtorId === me || b.creditorId === me);
  const others = balances.filter((b) => b.debtorId !== me && b.creditorId !== me);
  const net = me ? (memberNets(balances)[me] ?? 0) : 0;
  const money = (n: number) => formatMoney(n, data.currency);

  return (
    <Section
      title="Balances"
      aside={
        me && (
          <p className="text-sm font-semibold">
            {net > 0 ? `You're owed ${money(net)} overall` : net < 0 ? `You owe ${money(-net)} overall` : "You're all square"}
          </p>
        )
      }
    >
      {balances.length === 0 ? (
        <p className="text-muted">Nobody owes anybody anything.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {[...mine, ...others].map((b) => (
            <BalanceRow
              key={`${b.debtorId}|${b.creditorId}`}
              balance={b}
              data={data}
              me={me}
              name={name}
              repayableNow={b.debtorId === me ? repayable(balances, data.pending, me, b.creditorId) : 0}
              onRepay={() => onRepay(b.creditorId, repayable(balances, data.pending, me!, b.creditorId))}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

function BalanceRow({
  balance,
  data,
  me,
  name,
  repayableNow,
  onRepay,
}: {
  balance: PairBalance;
  data: MoneyData;
  me: string | null;
  name: (id: string) => string;
  /** What the acting Member can still record repaying here (0: nothing, or not theirs to repay). */
  repayableNow: number;
  onRepay: () => void;
}) {
  const money = (n: number) => formatMoney(n, data.currency);
  const who = (id: string) => (id === me ? "You" : name(id));
  const headline =
    balance.debtorId === me
      ? `You owe ${name(balance.creditorId)} ${money(balance.amount)}`
      : balance.creditorId === me
        ? `${name(balance.debtorId)} owes you ${money(balance.amount)}`
        : `${name(balance.debtorId)} owes ${name(balance.creditorId)} ${money(balance.amount)}`;
  const pendingHere = (simplified: boolean) =>
    data.settlements
      .filter(
        (s) =>
          s.status === "pending" &&
          s.payerId === balance.debtorId &&
          s.recipientId === balance.creditorId &&
          (s.simplifiedId !== null) === simplified,
      )
      .reduce((sum, s) => sum + s.amount, 0);
  const simplifiedFor = (settlementId: string) => {
    const leg = data.settlements.find((st) => st.id === settlementId);
    return leg?.simplifiedId ? data.simplified.find((sr) => sr.id === leg.simplifiedId) : undefined;
  };
  const repaidHere = pendingHere(false);
  const simplifiedHere = pendingHere(true);
  return (
    <li className="rounded-lg bg-surface inset-shadow-ring">
      <div className="flex min-h-13 flex-wrap items-center gap-3 px-4 py-2">
        <span className="flex-1 font-semibold">{headline}</span>
        {balance.disputedAmount > 0 && <span className="text-sm text-muted">+ {money(balance.disputedAmount)} disputed</span>}
        {repayableNow > 0 && (
          <button type="button" className={button.primary} onClick={onRepay}>
            <Icon name="wallet" />
            Record repayment
          </button>
        )}
      </div>
      {repaidHere > 0 && (
        <p className="px-4 pb-2 text-sm text-muted">
          {money(repaidHere)} repaid, waiting for {balance.creditorId === me ? "you" : name(balance.creditorId)} to confirm.
        </p>
      )}
      {simplifiedHere > 0 && (
        <p className="px-4 pb-2 text-sm text-muted">
          {money(simplifiedHere)} in a simplified repayment, waiting for its recipient to confirm.
        </p>
      )}
      <details className="group border-t border-line">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm font-semibold text-primary [&::-webkit-details-marker]:hidden">
          What it&apos;s made of
          <Icon name="down" className="transition-transform group-open:rotate-180" />
        </summary>
        <ul className="border-t border-line px-4 py-2 text-sm">
          {balance.items.map((item, i) => {
            const source = data.sources.get(item.sourceId);
            const simplified = item.source === "settlement" ? simplifiedFor(item.sourceId) : undefined;
            if (simplified) {
              // A leg: the debt the creditor here owed is settled by someone else's payment.
              return (
                <li key={`${item.sourceId}:${i}`} className="flex gap-3 py-1.5">
                  <span className="min-w-0 flex-1">
                    Simplified repayment <span className="text-muted">· {shortDate(item.occurredOn)}</span>
                  </span>
                  <span className="tabular-nums">
                    {who(simplified.payerId)} paid {simplified.recipientId === me ? "you" : name(simplified.recipientId)}, settling{" "}
                    {money(item.amount)} {item.creditorId === me ? "you owed" : `${name(item.creditorId)} owed`}{" "}
                    {item.debtorId === me ? "you" : name(item.debtorId)}
                  </span>
                </li>
              );
            }
            if (item.source === "settlement") {
              // Flows the other way: the creditor here is who repaid.
              return (
                <li key={`${item.sourceId}:${i}`} className="flex gap-3 py-1.5">
                  <span className="min-w-0 flex-1">
                    {source?.description ?? "Repayment"} <span className="text-muted">· {shortDate(item.occurredOn)}</span>
                  </span>
                  <span className="tabular-nums">
                    {who(item.creditorId)} repaid {item.debtorId === me ? "you" : name(item.debtorId)} {money(item.amount)}
                  </span>
                </li>
              );
            }
            return (
              <li key={`${item.sourceId}:${i}`} className="flex gap-3 py-1.5">
                <span className="min-w-0 flex-1">
                  {source ? source.description : "An expense"}{" "}
                  <span className="text-muted">· {shortDate(item.occurredOn)}</span>
                </span>
                <span className="tabular-nums">
                  {who(item.debtorId)} {item.debtorId === me ? "owe" : "owes"} {item.creditorId === me ? "you" : name(item.creditorId)}{" "}
                  {money(item.amount)}
                  {item.disputed && " (disputed)"}
                </span>
              </li>
            );
          })}
        </ul>
      </details>
    </li>
  );
}

export function Expenses({
  data,
  me,
  name,
  colourOf,
  onEdit,
  onReverse,
  onChanged,
  onShowMore,
  title = "Expenses",
  editLabel = "Correct",
  canOpenDispute = true,
}: {
  data: MoneyData;
  me: string | null;
  name: (id: string) => string;
  colourOf: (id: string) => string;
  /** Omitted while corrections are paused (archived). */
  onEdit?: (e: ExpenseView) => void;
  onReverse: (e: ExpenseView) => void;
  onChanged: () => void;
  /** Lists older expenses too, when there are more. */
  onShowMore?: () => void;
  title?: string;
  /** "Correct" for a current Payer; a departed Payer can only lower Shares. */
  editLabel?: string;
  /** Former Members can't open new Disputes. */
  canOpenDispute?: boolean;
}) {
  return (
    <Section title={title}>
      {data.expenses.length === 0 ? (
        <p className="text-muted">No expenses yet. Add one when you pay for something the Household shares.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg bg-surface inset-shadow-ring">
          {data.expenses.map((e) => {
            const myShare = e.shares.find((s) => s.memberId === me)?.amount;
            const reversed = e.reversedAt !== null;
            return (
              <li key={e.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex items-start gap-3">
                  <Avatar name={name(e.payerId)} colour={colourOf(e.payerId)} />
                  <div className="min-w-0 flex-1">
                    <p className={`font-semibold break-words ${reversed ? "text-muted line-through" : ""}`}>{e.description}</p>
                    <p className="text-sm text-muted">
                      {e.payerId === me ? "You" : name(e.payerId)} paid · {categoryLabel(e.category)} · {shortDate(e.spentOn)}
                      {e.version > 1 && !reversed && " · corrected"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className={`font-bold tabular-nums ${reversed ? "text-muted line-through" : ""}`}>
                      {formatMoney(e.total, e.currency)}
                    </p>
                    {myShare !== undefined && !reversed && (
                      <p className="text-sm text-muted tabular-nums">Your Share {formatMoney(myShare, e.currency)}</p>
                    )}
                  </div>
                </div>
                {reversed && <p className="text-sm text-muted">Reversed: {e.reversalReason}</p>}
                <details className="text-sm">
                  <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-primary">
                    {e.split === "equal" ? "Split equally" : "Exact Shares"} between {e.shares.length}
                  </summary>
                  <ul className="pb-1">
                    {e.shares.map((s) => (
                      <li key={s.memberId} className="flex gap-3 py-0.5">
                        <span className="flex-1">{s.memberId === me ? "You" : name(s.memberId)}</span>
                        <span className="tabular-nums">{formatMoney(s.amount, e.currency)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
                <ExpenseDisputes
                  expense={e}
                  disputes={data.disputes.filter((d) => d.expenseId === e.id)}
                  me={me}
                  name={name}
                  canOpen={canOpenDispute}
                  onChanged={onChanged}
                />
                {e.payerId === me && !reversed && (
                  <div className="flex gap-2">
                    {onEdit && (
                      <button type="button" className={button.ghost} onClick={() => onEdit(e)}>
                        <Icon name="pen" />
                        {editLabel}
                      </button>
                    )}
                    <button type="button" className={`${button.ghost} text-danger hover:bg-danger-tint`} onClick={() => onReverse(e)}>
                      <Icon name="undo" />
                      Reverse
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {onShowMore && (
        <div>
          <button type="button" className={button.ghost} onClick={onShowMore}>
            Show older expenses
          </button>
        </div>
      )}
    </Section>
  );
}

function Currency({
  data,
  actorId,
  archived,
  onChanged,
}: {
  data: MoneyData;
  actorId: string;
  archived: boolean;
  onChanged: () => void;
}) {
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const current = isCurrency(data.currency) ? CURRENCIES[data.currency] : null;

  async function change(code: string) {
    setSaving(true);
    setError(undefined);
    const { error: failed } = await createClient().rpc("set_household_currency", { p_actor: actorId, p_currency: code });
    setSaving(false);
    if (failed) setError(expenseActionError(failed));
    onChanged();
  }

  return (
    <Section title="Currency">
      {data.currencyLocked || archived ? (
        <p className="text-muted">
          {current ? `${current.name} (${data.currency})` : data.currency}.{" "}
          {data.currencyLocked ? "It's fixed now that expenses are recorded." : "It can't change while the Household is archived."}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {error && <FormAlert>{error}</FormAlert>}
          <label htmlFor="household-currency" className="text-sm font-semibold">
            The Household&apos;s currency
          </label>
          <select
            id="household-currency"
            className="block min-h-12 w-full max-w-xs rounded-sm border border-line-strong bg-surface px-3"
            value={data.currency}
            disabled={saving}
            onChange={(e) => void change(e.target.value)}
          >
            {Object.entries(CURRENCIES).map(([code, c]) => (
              <option key={code} value={code}>
                {c.name} ({code})
              </option>
            ))}
          </select>
          <p className="text-sm text-muted">Everyone uses one currency. It&apos;s fixed once the first expense is added.</p>
        </div>
      )}
    </Section>
  );
}

export function ReversePanel({
  expense,
  actorId,
  onClose,
  onReversed,
}: {
  expense: ExpenseView | null;
  actorId: string;
  onClose: () => void;
  onReversed: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function reverse() {
    if (!expense) return;
    if (!reason.trim()) {
      setError("Say why you're reversing it.");
      return;
    }
    setBusy(true);
    const { error: failed } = await createClient().rpc("reverse_expense", {
      p_actor: actorId,
      p_expense: expense.id,
      p_version: expense.version,
      p_reason: reason,
    });
    setBusy(false);
    if (failed) {
      setError(expenseActionError(failed));
      return;
    }
    setReason("");
    setError(undefined);
    onReversed();
  }

  return (
    <Panel
      open={expense !== null}
      title={expense ? `Reverse ${expense.description}` : "Reverse"}
      busy={busy}
      onClose={() => {
        setReason("");
        setError(undefined);
        onClose();
      }}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Keep it
          </button>
          <button type="button" className={button.danger} onClick={() => void reverse()} disabled={busy}>
            {busy ? "Reversing…" : "Reverse expense"}
          </button>
        </>
      }
    >
      {expense && (
        <div className="flex flex-col gap-4">
          <p>
            It stays in the record, crossed out, and stops counting in anyone&apos;s balance. This can&apos;t be undone:
            add it again if you need to.
          </p>
          <Field
            id="reverse-reason"
            label="Why"
            maxLength={200}
            autoComplete="off"
            data-autofocus=""
            placeholder="Paid twice by mistake"
            hint="Everyone sees this in the Activity log."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            error={error}
          />
        </div>
      )}
    </Panel>
  );
}
