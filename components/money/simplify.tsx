"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Icon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { FormAlert } from "@/components/ui/field";
import { Section } from "@/components/ui/section";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/board/weeks";
import { formatMoney, settlementActionError } from "@/lib/money";
import type { MoneyData, SimplifiedView } from "@/lib/money/load";
import { simplifyDebts, type Debt, type SimplifiedRepayment } from "@/lib/rules";
import { statusText, TextPanel, useMoneyAction } from "./settle-up";

/**
 * Simplified repayments (Household Pro, story 19). Suggestions are worked out
 * afresh from the current balances whenever anything changes, and change
 * nothing by themselves. The payer records one they've paid; it counts, and
 * clears each original debt it stands for exactly once, when its recipient
 * confirms. Disputed amounts, pairs with a repayment waiting for confirmation
 * and Former Members are left out.
 */
export function SimplifiedRepayments({
  data,
  me,
  memberOrder,
  name,
  archived,
  onChanged,
}: {
  data: MoneyData;
  me: string | null;
  /** Member ids in joining order, so suggestions come out the same for everyone. */
  memberOrder: string[];
  name: (id: string) => string;
  archived: boolean;
  onChanged: () => void;
}) {
  const plan = useMemo(
    () => (data.simplification ? simplifyDebts(data.simplification.debts, memberOrder) : []),
    [data.simplification, memberOrder],
  );
  const [recording, setRecording] = useState<SimplifiedRepayment | null>(null);
  const { show: showToast } = useToast();
  if (!data.simplification && data.simplified.length === 0) return null;

  const money = (n: number) => formatMoney(n, data.currency);
  const who = (id: string) => (id === me ? "you" : name(id));
  const Who = (id: string) => (id === me ? "You" : name(id));
  const suggestions = plan.filter((t) => t.legs.length > 1);
  const leftOut = data.simplification?.leftOut ?? [];

  return (
    <Section title="Simpler repayments">
      {data.simplification && (
        <>
          <p className="text-sm text-muted">
            Netting: if someone owes you and you owe someone else, they can pay that person directly. Fewer repayments, and
            everyone&apos;s overall balance stays exactly the same. No expense changes. It&apos;s optional: repaying as usual
            still works.
          </p>
          {suggestions.length === 0 ? (
            <p className="text-muted">Nothing to simplify right now: every balance is already as direct as it gets.</p>
          ) : (
            <>
              {plan.length < data.simplification.debts.length && (
                <p className="font-semibold">
                  {plan.length} {plan.length === 1 ? "repayment" : "repayments"} instead of {data.simplification.debts.length}{" "}
                  would settle everything that can be netted.
                </p>
              )}
              <ul className="flex flex-col gap-2">
                {suggestions.map((t) => (
                  <li key={`${t.payerId}|${t.recipientId}`} className="flex flex-col gap-2 rounded-lg bg-surface px-4 py-3 inset-shadow-ring">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="flex-1 font-semibold">
                        {Who(t.payerId)} {t.payerId === me ? "pay" : "pays"} {who(t.recipientId)} {money(t.amount)}
                      </span>
                      {t.payerId === me && !archived && (
                        <button type="button" className={button.primary} onClick={() => setRecording(t)}>
                          <Icon name="wallet" />
                          Record that I paid
                        </button>
                      )}
                    </div>
                    <LegList legs={t.legs} who={Who} whom={who} money={money} lead="Instead of" />
                  </li>
                ))}
              </ul>
            </>
          )}
          {leftOut.length > 0 && (
            <div className="text-sm">
              <p className="font-semibold">Left out</p>
              <ul className="list-disc pl-5 text-muted">
                {leftOut.map((l) => (
                  <li key={`${l.debtorId}|${l.creditorId}`}>
                    {l.reason === "former_member"
                      ? `${Who(l.debtorId)} and ${who(l.creditorId)}: someone has left, so settle this directly.`
                      : l.reason === "pending"
                        ? `${Who(l.debtorId)} and ${who(l.creditorId)}: a repayment is waiting for confirmation.`
                        : `${money(l.disputed)} disputed between ${who(l.debtorId)} and ${who(l.creditorId)}, until the Dispute closes.`}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {archived && (
            <p className="text-sm text-muted">This Household is archived: new simplified repayments are paused.</p>
          )}
        </>
      )}
      <SimplifiedList data={data} me={me} name={name} onChanged={onChanged} />
      {me && (
        <RecordSimplified
          suggestion={recording}
          actorId={me}
          who={Who}
          whom={who}
          money={money}
          onClose={() => setRecording(null)}
          onRecorded={() => {
            const to = recording ? who(recording.recipientId) : "they";
            setRecording(null);
            showToast({ text: `Simplified repayment recorded. It counts once ${to} confirms it.` });
            onChanged();
          }}
        />
      )}
    </Section>
  );
}

function LegList({
  legs,
  who,
  whom,
  money,
  lead,
}: {
  legs: Debt[];
  who: (id: string) => string;
  whom: (id: string) => string;
  money: (n: number) => string;
  lead: string;
}) {
  return (
    <p className="text-sm text-muted">
      {lead}:{" "}
      {legs.map((l, i) => (
        <span key={`${l.debtorId}|${l.creditorId}`}>
          {i > 0 && " · "}
          {who(l.debtorId)} {who(l.debtorId) === "You" ? "owe" : "owes"} {whom(l.creditorId)}{" "}
          <span className="tabular-nums">{money(l.amount)}</span>
        </span>
      ))}
    </p>
  );
}

function RecordSimplified({
  suggestion,
  actorId,
  who,
  whom,
  money,
  onClose,
  onRecorded,
}: {
  suggestion: SimplifiedRepayment | null;
  actorId: string;
  who: (id: string) => string;
  whom: (id: string) => string;
  money: (n: number) => string;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [shownFor, setShownFor] = useState<typeof suggestion>(null);
  if (suggestion !== shownFor) {
    setShownFor(suggestion);
    setError(undefined);
  }

  async function save() {
    if (!suggestion) return;
    setBusy(true);
    const { error: failed } = await createClient().rpc("record_simplified_repayment", {
      p_actor: actorId,
      p_recipient: suggestion.recipientId,
      p_amount: suggestion.amount,
      p_legs: suggestion.legs.map((l) => ({ debtor_id: l.debtorId, creditor_id: l.creditorId, amount: l.amount })),
    });
    setBusy(false);
    if (failed) {
      setError(settlementActionError(failed));
      return;
    }
    onRecorded();
  }

  return (
    <Panel
      open={suggestion !== null}
      title={suggestion ? `Pay ${whom(suggestion.recipientId)} directly` : "Simplified repayment"}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={button.primary} onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Record simplified repayment"}
          </button>
        </>
      }
    >
      {suggestion && (
        <div className="flex flex-col gap-4">
          <p>
            Record that you&apos;ve paid {whom(suggestion.recipientId)} <strong>{money(suggestion.amount)}</strong>. Nothing changes until{" "}
            {whom(suggestion.recipientId)} confirms receiving it. Then it settles, once:
          </p>
          <ul className="list-disc pl-5">
            {suggestion.legs.map((l) => (
              <li key={`${l.debtorId}|${l.creditorId}`}>
                {who(l.debtorId)} {who(l.debtorId) === "You" ? "owe" : "owes"} {whom(l.creditorId)} {money(l.amount)}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">
            Everyone&apos;s overall balance stays the same and every expense stays as it is. Until then, these amounts can&apos;t be
            repaid another way.
          </p>
          {error && <FormAlert>{error}</FormAlert>}
        </div>
      )}
    </Panel>
  );
}

/** Pending simplified repayments to answer or withdraw, then recent ones. */
function SimplifiedList({
  data,
  me,
  name,
  onChanged,
}: {
  data: MoneyData;
  me: string | null;
  name: (id: string) => string;
  onChanged: () => void;
}) {
  const { busy, run } = useMoneyAction(onChanged);
  const [rejecting, setRejecting] = useState<SimplifiedView | null>(null);
  if (data.simplified.length === 0) return null;
  const money = (s: SimplifiedView) => formatMoney(s.amount, s.currency);
  const who = (id: string) => (id === me ? "you" : name(id));
  const Who = (id: string) => (id === me ? "You" : name(id));

  return (
    <>
      <h3 className="font-semibold">Recorded</h3>
      <ul className="divide-y divide-line rounded-lg bg-surface inset-shadow-ring">
        {data.simplified.map((s) => {
          const pending = s.status === "pending";
          const toMe = pending && s.recipientId === me;
          const fromMe = pending && s.payerId === me;
          return (
            <li key={s.id} className={`flex flex-col gap-2 px-4 py-3 ${toMe ? "bg-primary-tint" : ""}`}>
              <p>
                <strong>{Who(s.payerId)}</strong> paid <strong>{who(s.recipientId)}</strong>{" "}
                <strong className="tabular-nums">{money(s)}</strong>
                <span className="text-sm text-muted"> · simplified · {shortDate(s.createdAt.slice(0, 10))}</span>
              </p>
              <LegList
                legs={s.legs}
                who={Who}
                whom={who}
                money={(n) => formatMoney(n, s.currency)}
                lead={s.status === "confirmed" ? "Settled" : "Settles"}
              />
              <p className="text-sm text-muted">
                {pending
                  ? toMe
                    ? "Did you receive it? It counts only once you confirm."
                    : `Waiting for ${who(s.recipientId)} to confirm. It doesn't count until then.`
                  : s.status === "confirmed"
                    ? "Confirmed."
                    : s.status === "rejected"
                      ? `Not received${s.rejectReason ? `: ${s.rejectReason}` : "."}`
                      : "Withdrawn."}
              </p>
              {toMe && (
                <div className="flex gap-2 max-md:[&>*]:flex-1">
                  <button
                    type="button"
                    className={button.primary}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        s.id,
                        (c) => c.rpc("confirm_simplified_repayment", { p_actor: me!, p_repayment: s.id }),
                        (d) => statusText(d, "confirmed", `Confirmed. ${money(s)} from ${name(s.payerId)} settles every debt listed.`),
                      )
                    }
                  >
                    <Icon name="check" />
                    Confirm received
                  </button>
                  <button type="button" className={button.secondary} disabled={busy !== null} onClick={() => setRejecting(s)}>
                    Not received
                  </button>
                </div>
              )}
              {fromMe && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={button.ghost}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        s.id,
                        (c) => c.rpc("cancel_simplified_repayment", { p_actor: me!, p_repayment: s.id }),
                        (d) => statusText(d, "cancelled", "Simplified repayment withdrawn."),
                      )
                    }
                  >
                    Withdraw
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {me && (
        <TextPanel
          open={rejecting !== null}
          title="Not received"
          intro={
            rejecting && (
              <p>
                {name(rejecting.payerId)} says they paid you {money(rejecting)}. If it hasn&apos;t arrived, nothing it settles
                changes, and they&apos;ll see your note.
              </p>
            )
          }
          label="Note (optional)"
          placeholder="Nothing in my account yet"
          hint={`${rejecting ? name(rejecting.payerId) : "They"} will see this.`}
          action="Mark not received"
          optional
          onClose={() => setRejecting(null)}
          onSubmit={async (reason) => {
            const s = rejecting!;
            const ok = await run(
              s.id,
              (c) => c.rpc("reject_simplified_repayment", { p_actor: me, p_repayment: s.id, p_reason: reason || null }),
              (d) => statusText(d, "rejected", `Marked not received. ${name(s.payerId)} has been told.`),
            );
            if (ok) setRejecting(null);
            return undefined;
          }}
        />
      )}
    </>
  );
}
